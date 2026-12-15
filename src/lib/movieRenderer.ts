import {
  findEventAtTime,
  type MovieDiffLine,
  type MovieEvent,
  type MovieTimeline,
} from "./movieTimeline";

export const MOVIE_WIDTH = 1280;
export const MOVIE_HEIGHT = 720;
export const MOVIE_FPS = 30;

export type MovieTheme = "dark" | "light";

export interface MovieRenderOptions {
  theme: MovieTheme;
}

interface Palette {
  bg: string;
  surface: string;
  surfaceElevated: string;
  border: string;
  borderStrong: string;
  text: string;
  textSecondary: string;
  textMuted: string;
  invertBg: string;
  invertText: string;
  pillBg: string;
  pillText: string;
  addBg: string;
  addText: string;
  addBorder: string;
  removeBg: string;
  removeText: string;
  removeBorder: string;
  trackBg: string;
  trackFill: string;
  tickDoc: string;
  tickIssue: string;
  tickComment: string;
  tickResolved: string;
}

const DARK_PALETTE: Palette = {
  bg: "#0a0a0a",
  surface: "#111111",
  surfaceElevated: "#171717",
  border: "#222222",
  borderStrong: "#3a3a3a",
  text: "#fafafa",
  textSecondary: "#b5b5b5",
  textMuted: "#6e6e6e",
  invertBg: "#fafafa",
  invertText: "#0a0a0a",
  pillBg: "#1c1c1c",
  pillText: "#d4d4d4",
  addBg: "rgba(16, 185, 129, 0.14)",
  addText: "#34d399",
  addBorder: "rgba(52, 211, 153, 0.45)",
  removeBg: "rgba(244, 63, 94, 0.14)",
  removeText: "#fb7185",
  removeBorder: "rgba(251, 113, 133, 0.45)",
  trackBg: "#222222",
  trackFill: "#fafafa",
  tickDoc: "#fafafa",
  tickIssue: "#a3a3a3",
  tickComment: "#525252",
  tickResolved: "#34d399",
};

const LIGHT_PALETTE: Palette = {
  bg: "#ffffff",
  surface: "#fafafa",
  surfaceElevated: "#f3f3f3",
  border: "#e5e5e5",
  borderStrong: "#c7c7c7",
  text: "#0a0a0a",
  textSecondary: "#4a4a4a",
  textMuted: "#8a8a8a",
  invertBg: "#0a0a0a",
  invertText: "#ffffff",
  pillBg: "#efefef",
  pillText: "#262626",
  addBg: "rgba(16, 185, 129, 0.12)",
  addText: "#047857",
  addBorder: "rgba(4, 120, 87, 0.35)",
  removeBg: "rgba(225, 29, 72, 0.10)",
  removeText: "#be123c",
  removeBorder: "rgba(190, 18, 60, 0.35)",
  trackBg: "#e5e5e5",
  trackFill: "#0a0a0a",
  tickDoc: "#0a0a0a",
  tickIssue: "#525252",
  tickComment: "#b5b5b5",
  tickResolved: "#047857",
};

const SANS = '"DM Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
const MONO = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';

const easeOutCubic = (x: number): number => {
  const c = Math.max(0, Math.min(1, x));
  return 1 - (1 - c) ** 3;
};

const clamp01 = (x: number): number => Math.max(0, Math.min(1, x));

export const formatClock = (seconds: number): string => {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
};

const formatDateShort = (ms: number, includeYear = true): string =>
  new Date(ms).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(includeYear ? { year: "numeric" } : {}),
  });

export const formatMoviePeriod = (startMs: number, endMs: number): string => {
  const aMs = Math.min(startMs, endMs);
  const bMs = Math.max(startMs, endMs);
  const a = new Date(aMs);
  const b = new Date(bMs);
  const sameYear = a.getFullYear() === b.getFullYear();
  const sameDay =
    sameYear && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
  if (sameDay) {
    return formatDateShort(aMs, true);
  }
  if (sameYear) {
    return `${formatDateShort(aMs, false)} – ${formatDateShort(bMs, true)}`;
  }
  return `${formatDateShort(aMs, true)} – ${formatDateShort(bMs, true)}`;
};

export const formatMovieSpan = (startMs: number, endMs: number): string | null => {
  const diffMs = Math.max(0, Math.abs(endMs - startMs));
  const a = new Date(Math.min(startMs, endMs));
  const b = new Date(Math.max(startMs, endMs));
  const startDay = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const endDay = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  const calendarDays = Math.round((endDay - startDay) / 86_400_000) + 1;

  if (calendarDays <= 1) {
    const hours = Math.round(diffMs / 3_600_000);
    return hours >= 2 ? `${hours} hours` : null;
  }
  if (calendarDays < 28) {
    return `${calendarDays} days`;
  }
  if (calendarDays < 60) {
    const weeks = Math.max(4, Math.round(calendarDays / 7));
    return `${weeks} weeks`;
  }
  const months = Math.max(2, Math.round(calendarDays / 30));
  return `${months} months`;
};

export const formatMoviePeriodWithSpan = (
  startMs: number,
  endMs: number,
): string => {
  const period = formatMoviePeriod(startMs, endMs);
  const span = formatMovieSpan(startMs, endMs);
  return span ? `${period} · ${span}` : period;
};

export const formatEventDateLabel = (
  event: Pick<MovieEvent, "dateLabel" | "timestamp">,
  spansMultipleYears: boolean,
): string => {
  const curated = event.dateLabel?.trim();
  if (curated) return curated;
  return formatDateShort(event.timestamp, spansMultipleYears);
};

export const formatTimelineMarkerDate = (
  event: Pick<MovieEvent, "dateLabel" | "timestamp">,
  spansMultipleYears: boolean,
): string => {
  const curated = event.dateLabel?.trim();
  if (curated) {
    // Keep axis markers compact if Claire wrote a range like "Nov 8 → Dec 6"
    const arrowParts = curated.split(/[→–-]/).map((s) => s.trim()).filter(Boolean);
    const chosen = arrowParts.length > 1 ? arrowParts[arrowParts.length - 1] : curated;
    if (chosen.length <= 14) return chosen;
  }
  return formatDateShort(event.timestamp, spansMultipleYears);
};

export const stripTicketNoise = (raw: string): string => {
  if (!raw) return "";
  return raw
    // Strip leading ticket/issue/PR prefixes like "#18 ", "PR #1008: ", "Issue #12 - "
    .replace(/^\s*(?:(?:PR|Issue|Ticket)\s+)?#\d+(?:\s*[–—:\-]\s*|\s+)/i, "")
    // Strip parenthetical ticket/PR refs like "(#12)", "(PR #1008)", "(#8, #12)"
    .replace(
      /\s*\(\s*(?:(?:PRs?|Issues?|Tickets?)\s+)?#\d+(?:\s*[,/&–—-]\s*#?\d+)*\s*\)/gi,
      "",
    )
    // Strip inline "PR #1008" / "issue #12" / standalone "#12" noise
    .replace(/\b(?:PRs?|Issues?|Tickets?)\s+#\d+(?:\s*[–—-]\s*#?\d+)?\b/gi, "")
    .replace(/(?:^|\s)#\d+\b/g, " ")
    // Clean up stray punctuation or double spaces left behind
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
};

const isSpecialStoryEvent = (event: MovieEvent): boolean =>
  event.storyKind === "directive" ||
  event.storyKind === "pivot" ||
  event.storyKind === "metric" ||
  event.storyKind === "shipped" ||
  event.storyKind === "time_jump" ||
  event.kind === "doc_edit" ||
  event.closesIssue;

const roundedRectPath = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) => {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
};

const fillStrokeRoundedRect = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: string,
  stroke?: string,
) => {
  roundedRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.stroke();
  }
};

const truncateToWidth = (
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
): string => {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return `${text.slice(0, Math.max(0, lo)).trimEnd()}…`;
};

const wrapText = (
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines: number,
): string[] => {
  if (!text.trim() || maxLines <= 0) return [];
  const paragraphs = text.split("\n");
  const lines: string[] = [];

  for (let pIdx = 0; pIdx < paragraphs.length; pIdx++) {
    const para = paragraphs[pIdx].trim();
    if (!para) {
      if (lines.length > 0 && lines[lines.length - 1] !== "") {
        lines.push("");
        if (lines.length >= maxLines) break;
      }
      continue;
    }

    const words = para.split(/\s+/);
    let current = "";
    for (let wIdx = 0; wIdx < words.length; wIdx++) {
      let word = words[wIdx];
      // Hard-break ultra-long tokens (like URLs)
      if (ctx.measureText(word).width > maxWidth) {
        if (current) {
          lines.push(current);
          current = "";
          if (lines.length >= maxLines) break;
        }
        word = truncateToWidth(ctx, word, maxWidth);
      }
      const next = current ? `${current} ${word}` : word;
      if (ctx.measureText(next).width <= maxWidth) {
        current = next;
      } else {
        if (current) {
          lines.push(current);
          if (lines.length >= maxLines) {
            current = "";
            break;
          }
        }
        current = word;
      }
    }
    if (current && lines.length < maxLines) {
      lines.push(current);
    }
    if (lines.length >= maxLines) {
      // Check if there was remaining text to add ellipsis
      const last = lines[maxLines - 1];
      const hasMore = pIdx < paragraphs.length - 1;
      if (hasMore && last && !last.endsWith("…")) {
        lines[maxLines - 1] = truncateToWidth(ctx, `${last}…`, maxWidth);
      }
      break;
    }
  }

  return lines.slice(0, maxLines);
};

const drawPill = (
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  text: string,
  opts: {
    bg: string;
    fg: string;
    border?: string;
    font?: string;
    padX?: number;
    height?: number;
  },
): number => {
  const font = opts.font ?? `500 11.5px ${MONO}`;
  const padX = opts.padX ?? 10;
  const height = opts.height ?? 24;
  ctx.font = font;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const textW = ctx.measureText(text).width;
  const w = Math.ceil(textW + padX * 2);
  fillStrokeRoundedRect(ctx, x, y, w, height, height / 2, opts.bg, opts.border);
  ctx.fillStyle = opts.fg;
  ctx.fillText(text, x + padX, y + height / 2 + 0.5);
  return w;
};

const renderIntro = (
  ctx: CanvasRenderingContext2D,
  timeline: MovieTimeline,
  progress: number,
  p: Palette,
) => {
  const enter = easeOutCubic(clamp01(progress / 0.35));
  const exit = progress > 0.84 ? 1 - clamp01((progress - 0.84) / 0.16) : 1;
  const alpha = enter * exit;

  ctx.save();
  ctx.globalAlpha = alpha;

  // Subtle architectural outer frame
  fillStrokeRoundedRect(ctx, 40, 40, MOVIE_WIDTH - 80, MOVIE_HEIGHT - 80, 20, p.surface, p.border);

  const cx = MOVIE_WIDTH / 2;
  const slideY = (1 - enter) * 18;

  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const isHighlights = timeline.mode === "highlights";

  // Top label
  ctx.font = `500 14px ${MONO}`;
  ctx.fillStyle = p.textMuted;
  ctx.fillText(
    isHighlights ? "declare  ·  project highlights" : "declare  ·  project history",
    cx,
    228 + slideY * 0.5,
  );

  // Project name
  ctx.font = `600 62px ${SANS}`;
  ctx.fillStyle = p.text;
  const displayName = truncateToWidth(ctx, timeline.projectName, 980);
  ctx.fillText(displayName, cx, 310 + slideY);

  // Expanding center hairline
  const ruleW = 460 * easeOutCubic(clamp01((progress - 0.08) / 0.4));
  ctx.fillStyle = p.borderStrong;
  ctx.fillRect(cx - ruleW / 2, 360 + slideY * 0.6, ruleW, 1);

  // Prominent time-period pill so viewers immediately know what period the movie covers
  const periodLabel = formatMoviePeriodWithSpan(
    timeline.stats.firstTimestamp,
    timeline.stats.lastTimestamp,
  );
  ctx.font = `500 13.5px ${MONO}`;
  const pillW = Math.ceil(ctx.measureText(periodLabel).width + 32);
  fillStrokeRoundedRect(
    ctx,
    cx - pillW / 2,
    386 + slideY * 0.6,
    pillW,
    32,
    16,
    p.pillBg,
    p.borderStrong,
  );
  ctx.fillStyle = p.text;
  ctx.fillText(periodLabel, cx, 402.5 + slideY * 0.6);

  if (isHighlights && timeline.subtitle) {
    ctx.font = `500 21px ${SANS}`;
    ctx.fillStyle = p.textSecondary;
    ctx.fillText(
      truncateToWidth(ctx, timeline.subtitle, 900),
      cx,
      454 + slideY * 0.6,
    );
    ctx.font = `400 13px ${MONO}`;
    ctx.fillStyle = p.textMuted;
    ctx.fillText(
      `${timeline.events.length} ${timeline.events.length === 1 ? "highlight" : "highlights"}`,
      cx,
      498 + slideY * 0.6,
    );
  } else {
    // Stats line
    const statsParts = isHighlights
      ? [
          `${timeline.events.length} ${timeline.events.length === 1 ? "highlight" : "highlights"}`,
          `${timeline.stats.docEdits} ${timeline.stats.docEdits === 1 ? "doc version" : "doc versions"}`,
          `${timeline.stats.issuesClosed} resolved`,
        ]
      : [
          `${timeline.stats.docEdits} ${timeline.stats.docEdits === 1 ? "doc version" : "doc versions"}`,
          `${timeline.stats.issuesOpened} ${timeline.stats.issuesOpened === 1 ? "issue" : "issues"}`,
          `${timeline.stats.comments} ${timeline.stats.comments === 1 ? "comment" : "comments"}`,
        ];
    ctx.font = `400 18px ${SANS}`;
    ctx.fillStyle = p.textSecondary;
    ctx.fillText(statsParts.join("   ·   "), cx, 456 + slideY * 0.6);
  }

  ctx.restore();
};

const renderOutro = (
  ctx: CanvasRenderingContext2D,
  timeline: MovieTimeline,
  progress: number,
  p: Palette,
) => {
  const enter = easeOutCubic(clamp01(progress / 0.3));

  ctx.save();
  ctx.globalAlpha = enter;

  fillStrokeRoundedRect(ctx, 40, 40, MOVIE_WIDTH - 80, MOVIE_HEIGHT - 80, 20, p.surface, p.border);

  const cx = MOVIE_WIDTH / 2;
  const slideY = (1 - enter) * 14;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  ctx.font = `500 14px ${MONO}`;
  ctx.fillStyle = p.textMuted;
  ctx.fillText("declare", cx, 186 + slideY * 0.4);

  ctx.font = `600 50px ${SANS}`;
  ctx.fillStyle = p.text;
  ctx.fillText(truncateToWidth(ctx, timeline.projectName, 960), cx, 248 + slideY);

  // Time period bookend
  const periodLabel = formatMoviePeriodWithSpan(
    timeline.stats.firstTimestamp,
    timeline.stats.lastTimestamp,
  );
  ctx.font = `400 13.5px ${MONO}`;
  ctx.fillStyle = p.textSecondary;
  ctx.fillText(periodLabel, cx, 300 + slideY * 0.6);

  // 3-column summary stats
  const cols = [
    {
      value: `v${timeline.stats.latestVersion}`,
      label: "document versions",
    },
    {
      value: `${timeline.stats.issuesClosed} / ${timeline.stats.issuesOpened}`,
      label: "issues resolved",
    },
    {
      value: String(timeline.stats.comments),
      label: "comments",
    },
  ];
  const spacing = 260;
  const baseY = 394 + slideY * 0.6;
  for (let i = 0; i < cols.length; i++) {
    const colX = cx + (i - 1) * spacing;
    ctx.font = `600 38px ${SANS}`;
    ctx.fillStyle = p.text;
    ctx.fillText(cols[i].value, colX, baseY);

    ctx.font = `400 13px ${MONO}`;
    ctx.fillStyle = p.textMuted;
    ctx.fillText(cols[i].label, colX, baseY + 38);

    if (i < cols.length - 1) {
      ctx.fillStyle = p.border;
      ctx.fillRect(colX + spacing / 2, baseY - 26, 1, 76);
    }
  }

  ctx.font = `400 13px ${MONO}`;
  ctx.fillStyle = p.textMuted;
  ctx.fillText(
    typeof window !== "undefined" && window.location?.host
      ? window.location.host
      : "declare",
    cx,
    560,
  );

  ctx.restore();
};

const drawTypewriterLines = (
  ctx: CanvasRenderingContext2D,
  lines: string[],
  x: number,
  startY: number,
  lineHeight: number,
  progress: number,
  showCursor: boolean,
  cursorColor: string,
  cursorHeight: number,
): number => {
  const totalChars = lines.reduce(
    (sum, line) => sum + Math.max(1, line.length),
    0,
  );
  const revealedBudget = Math.floor(clamp01(progress) * totalChars);

  let consumed = 0;
  let cy = startY;
  let cursorPos: { x: number; y: number } | null = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === "") {
      consumed += 1;
      cy += Math.round(lineHeight * 0.45);
      if (consumed >= revealedBudget && progress < 1) {
        cursorPos = { x, y: cy };
        break;
      }
      continue;
    }

    const remaining = revealedBudget - consumed;
    if (remaining <= 0 && progress < 1) {
      if (!cursorPos) cursorPos = { x, y: cy };
      break;
    }

    const slice =
      progress >= 1 || remaining >= line.length
        ? line
        : line.slice(0, Math.max(0, remaining));
    ctx.fillText(slice, x, cy);

    if (progress < 1 && remaining < line.length) {
      cursorPos = { x: x + ctx.measureText(slice).width + 2, y: cy };
      cy += lineHeight;
      break;
    }

    consumed += line.length;
    cy += lineHeight;
  }

  if (showCursor && cursorPos) {
    ctx.save();
    ctx.fillStyle = cursorColor;
    ctx.fillRect(cursorPos.x, cursorPos.y + 2, 2.5, cursorHeight);
    ctx.restore();
  }

  return cy;
};

const drawDiffContent = (
  ctx: CanvasRenderingContext2D,
  diffLines: MovieDiffLine[],
  x: number,
  y: number,
  w: number,
  h: number,
  revealProgress: number,
  p: Palette,
) => {
  const rowH = 25;
  const maxRows = Math.max(1, Math.floor((h - 18) / rowH));
  const visible = diffLines.slice(0, maxRows);
  const totalLines = Math.max(1, visible.length);
  const exactFloat = clamp01(revealProgress) * totalLines;

  ctx.font = `400 13.5px ${MONO}`;
  ctx.textBaseline = "middle";
  ctx.textAlign = "left";

  let cy = y + 10;
  for (let i = 0; i < visible.length; i++) {
    const line = visible[i];
    const lineProgress = clamp01(exactFloat - i);
    if (lineProgress <= 0 && line.type !== "same") {
      cy += rowH;
      continue;
    }

    ctx.save();
    if (line.type === "skip") {
      ctx.globalAlpha = 0.7 * Math.max(0.25, lineProgress);
      ctx.fillStyle = p.textMuted;
      ctx.font = `400 11.5px ${MONO}`;
      ctx.fillText(
        `⋯  ${line.count ?? 0} unchanged ${(line.count ?? 0) === 1 ? "line" : "lines"}`,
        x + 16,
        cy + rowH / 2,
      );
      ctx.font = `400 13.5px ${MONO}`;
    } else {
      const prefix =
        line.type === "add" ? "+ " : line.type === "remove" ? "- " : "  ";
      const fullText = truncateToWidth(ctx, `${prefix}${line.text}`, w - 34);

      if (line.type === "add") {
        ctx.fillStyle = p.addBg;
        ctx.fillRect(x, cy, w, rowH - 1);
        ctx.fillStyle = p.addBorder;
        ctx.fillRect(x, cy, 3, rowH - 1);
        ctx.fillStyle = p.addText;
      } else if (line.type === "remove") {
        ctx.fillStyle = p.removeBg;
        ctx.fillRect(x, cy, w, rowH - 1);
        ctx.fillStyle = p.removeBorder;
        ctx.fillRect(x, cy, 3, rowH - 1);
        ctx.fillStyle = p.removeText;
      } else {
        ctx.globalAlpha = 0.58;
        ctx.fillStyle = p.textSecondary;
      }

      const shown =
        line.type === "same" || lineProgress >= 1
          ? fullText
          : fullText.slice(0, Math.max(1, Math.floor(fullText.length * lineProgress)));
      ctx.fillText(shown, x + 14, cy + rowH / 2);

      if (line.type !== "same" && lineProgress > 0 && lineProgress < 1) {
        const cx = x + 14 + ctx.measureText(shown).width + 2;
        ctx.fillRect(cx, cy + 5, 2, rowH - 10);
      }
    }

    ctx.restore();
    cy += rowH;
  }

  if (diffLines.length > maxRows) {
    ctx.fillStyle = p.textMuted;
    ctx.font = `400 11.5px ${MONO}`;
    ctx.fillText(
      `+${diffLines.length - maxRows} more lines`,
      x + 16,
      y + h - 14,
    );
  }
};

const renderEventStage = (
  ctx: CanvasRenderingContext2D,
  timeline: MovieTimeline,
  event: MovieEvent,
  localSec: number,
  timeSec: number,
  p: Palette,
) => {
  // Top header bar (minimal & calm)
  ctx.fillStyle = p.bg;
  ctx.fillRect(0, 0, MOVIE_WIDTH, 64);
  ctx.fillStyle = p.border;
  ctx.fillRect(0, 63, MOVIE_WIDTH, 1);

  ctx.textBaseline = "middle";
  ctx.textAlign = "left";
  ctx.font = `600 17px ${SANS}`;
  ctx.fillStyle = p.text;
  ctx.fillText("declare", 40, 32);
  const brandW = ctx.measureText("declare").width;

  ctx.font = `400 17px ${SANS}`;
  ctx.fillStyle = p.textMuted;
  ctx.fillText("/", 40 + brandW + 10, 32);

  ctx.font = `500 16px ${SANS}`;
  ctx.fillStyle = p.textSecondary;
  const projDisplay = truncateToWidth(ctx, timeline.projectName, 440);
  const projX = 40 + brandW + 26;
  ctx.fillText(projDisplay, projX, 32);

  // Header right: overall movie time period (shown cleanly in one place)
  const spansMultipleYears =
    new Date(timeline.stats.firstTimestamp).getFullYear() !==
    new Date(timeline.stats.lastTimestamp).getFullYear();
  const periodWithSpan = formatMoviePeriodWithSpan(
    timeline.stats.firstTimestamp,
    timeline.stats.lastTimestamp,
  );
  const eventDateText = formatEventDateLabel(event, spansMultipleYears);
  ctx.textAlign = "right";
  ctx.font = `400 12.5px ${MONO}`;
  ctx.fillStyle = p.textMuted;
  ctx.fillText(periodWithSpan, MOVIE_WIDTH - 40, 32.5);

  // Smooth card entrance / exit
  const enter = easeOutCubic(clamp01(localSec / 0.24));
  const exitWindow = Math.min(0.18, event.durationSec * 0.14);
  const remaining = event.durationSec - localSec;
  const exit =
    remaining < exitWindow && exitWindow > 0
      ? clamp01(remaining / exitWindow)
      : 1;
  const cardAlpha = 0.2 + 0.8 * Math.min(enter, exit);
  const slideY = (1 - enter) * 14;

  // One thing at a time: centered focused stage
  const isDocEdit = event.kind === "doc_edit";
  const hasDocDiff =
    (isDocEdit || event.diffLines != null) &&
    (event.diffLines?.length ?? 0) > 0;
  const showsMetricHero =
    event.storyKind === "metric" && Boolean(event.metricCard);
  const showsSwarmGrid =
    event.storyKind === "swarm" && Boolean(event.threads && event.threads.length > 0);
  const showsDiffStage = hasDocDiff && !showsMetricHero && !showsSwarmGrid;

  const cleanExcerpt = stripTicketNoise(event.excerpt);
  const stageW = showsDiffStage ? 960 : 880;
  const stageX = Math.round((MOVIE_WIDTH - stageW) / 2);
  const stageY = 88;
  const stageH = 534;

  // Cinematic minimalist chapter card for time jumps in Highlight mode
  if (event.storyKind === "time_jump") {
    const frac = event.durationSec > 0 ? clamp01(localSec / event.durationSec) : 1;
    const cx = MOVIE_WIDTH / 2;
    ctx.save();
    ctx.globalAlpha = cardAlpha;
    const sy = stageY + slideY;
    fillStrokeRoundedRect(ctx, stageX, sy, stageW, stageH, 20, p.surface, p.border);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";

    if (event.dateLabel) {
      ctx.font = `500 13px ${MONO}`;
      ctx.fillStyle = p.textMuted;
      ctx.fillText(event.dateLabel.toUpperCase(), cx, sy + 188);
    }

    ctx.font = `600 46px ${SANS}`;
    ctx.fillStyle = p.text;
    ctx.fillText(
      truncateToWidth(ctx, event.headline, stageW - 120),
      cx,
      sy + 252,
    );

    const ruleW = 220 * easeOutCubic(clamp01(frac / 0.30));
    ctx.fillStyle = p.borderStrong;
    ctx.fillRect(cx - ruleW / 2, sy + 306, ruleW, 1);

    if (cleanExcerpt) {
      ctx.save();
      ctx.globalAlpha = easeOutCubic(clamp01((frac - 0.10) / 0.24));
      ctx.font = `400 19px ${SANS}`;
      ctx.fillStyle = p.textSecondary;
      const lines = wrapText(ctx, cleanExcerpt, stageW - 160, 2);
      lines.forEach((line, i) => {
        ctx.fillText(line, cx, sy + 350 + i * 30);
      });
      ctx.restore();
    }

    ctx.restore();
  } else {
  ctx.save();
  ctx.globalAlpha = cardAlpha;
  const sy = stageY + slideY;

  const cardBorder =
    event.tone === "alert"
      ? p.removeBorder
      : event.tone === "positive"
        ? p.addBorder
        : p.borderStrong;

  fillStrokeRoundedRect(ctx, stageX, sy, stageW, stageH, 20, p.surface, cardBorder);

  // Subtle top accent bar inside card
  ctx.save();
  roundedRectPath(ctx, stageX, sy, stageW, stageH, 20);
  ctx.clip();
  ctx.fillStyle =
    event.tone === "alert"
      ? p.removeText
      : event.tone === "positive"
        ? p.addText
        : event.isClaire
          ? p.text
          : p.borderStrong;
  ctx.fillRect(stageX, sy, stageW, 3);

  const innerX = stageX + 42;
  const innerW = stageW - 84;
  let tagX = innerX;
  const tagY = sy + 32;

  // 1. Primary Story Tag (METRIC IMPROVED / OWNER DIRECTIVE / SPEC PIVOT / SHIPPED / PARALLEL THREADS)
  const actionStyle =
    event.tone === "alert"
      ? { bg: p.removeBg, fg: p.removeText, border: p.removeBorder }
      : event.tone === "positive"
        ? { bg: p.addBg, fg: p.addText, border: p.addBorder }
        : { bg: p.invertBg, fg: p.invertText };

  tagX +=
    drawPill(ctx, tagX, tagY, event.actionTag, {
      ...actionStyle,
      height: 26,
      padX: 11,
      font: `600 11.5px ${MONO}`,
    }) + 12;

  // 2. Quiet actor attribution (plain typography — zero ticket numbers or pill clutter)
  if (event.actor) {
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.font = `400 13px ${SANS}`;
    ctx.fillStyle = p.textMuted;
    ctx.fillText(`·  ${event.actor}`, tagX, tagY + 13);
    tagX += ctx.measureText(`·  ${event.actor}`).width + 12;
  }

  // 3. Right-aligned clean event date stamp (single, unambiguous date for this milestone)
  {
    const rx = innerX + innerW;
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.font = `500 12.5px ${MONO}`;
    const dateStampW = ctx.measureText(eventDateText).width;
    if (rx - dateStampW > tagX + 12) {
      ctx.fillStyle = p.textSecondary;
      ctx.fillText(eventDateText, rx, tagY + 13);
    }
  }

  // Self-writing progress phases — finish writing by ~50% so the second half holds still for reading
  const frac = event.durationSec > 0 ? clamp01(localSec / event.durationSec) : 1;
  const headlineProgress = clamp01(frac / 0.16);
  const bodyProgress = clamp01((frac - 0.12) / 0.38);
  const blinkOn = Math.floor(timeSec * 4) % 2 === 0;

  // Headline (self-writing; editorial quote bar for Owner Directives)
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const isDirective = event.storyKind === "directive";
  ctx.font = isDirective ? `600 30px ${SANS}` : `600 28px ${SANS}`;
  ctx.fillStyle = p.text;
  const cleanHeadline = stripTicketNoise(event.headline) || event.headline;
  const headX = isDirective ? innerX + 22 : innerX;
  const headW = isDirective ? innerW - 22 : innerW;
  const headLines = wrapText(ctx, cleanHeadline, headW, 2);
  const headStartY = sy + 78;
  let cursorY = drawTypewriterLines(
    ctx,
    headLines,
    headX,
    headStartY,
    isDirective ? 38 : 36,
    headlineProgress,
    headlineProgress < 1 && blinkOn,
    p.text,
    isDirective ? 28 : 26,
  );
  if (isDirective) {
    ctx.fillStyle = p.text;
    ctx.fillRect(innerX, headStartY + 3, 4, Math.max(30, cursorY - headStartY - 8));
  }

  // Subtle subheadline once headline completes
  if (event.subheadline) {
    ctx.save();
    ctx.globalAlpha = easeOutCubic(clamp01((frac - 0.08) / 0.10));
    ctx.font = `400 13px ${MONO}`;
    ctx.fillStyle = p.textMuted;
    ctx.fillText(truncateToWidth(ctx, event.subheadline, innerW), innerX, cursorY + 4);
    ctx.restore();
    cursorY += 28;
  }

  // Divider
  cursorY += 10;
  ctx.fillStyle = p.border;
  ctx.fillRect(innerX, cursorY, innerW, 1);
  cursorY += 20;

  // Body stage: metric hero card, parallel swarm grid, document diff, or self-writing prose
  const bodyBottom = sy + stageH - 28;
  const availH = Math.max(80, bodyBottom - cursorY);

  if (event.storyKind === "metric" && event.metricCard) {
    const m = event.metricCard;
    const heroH = 154;
    const heroReveal = easeOutCubic(clamp01((frac - 0.08) / 0.18));
    const afterReveal = easeOutCubic(clamp01((frac - 0.16) / 0.18));

    ctx.save();
    ctx.globalAlpha = heroReveal;
    fillStrokeRoundedRect(
      ctx,
      innerX,
      cursorY,
      innerW,
      heroH,
      16,
      p.surfaceElevated,
      event.tone === "alert" ? p.removeBorder : p.addBorder,
    );

    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `500 12px ${MONO}`;
    ctx.fillStyle = p.textMuted;
    ctx.fillText(
      truncateToWidth(ctx, m.label.toUpperCase(), innerW - 56),
      innerX + 28,
      cursorY + 22,
    );

    const numY = cursorY + 62;
    let nx = innerX + 28;
    ctx.textBaseline = "middle";

    if (m.before) {
      ctx.font = `500 34px ${SANS}`;
      ctx.fillStyle = p.textMuted;
      ctx.fillText(m.before, nx, numY + 26);
      nx += ctx.measureText(m.before).width + 20;

      ctx.font = `400 28px ${SANS}`;
      ctx.fillStyle = p.textMuted;
      ctx.fillText("→", nx, numY + 26);
      nx += ctx.measureText("→").width + 20;
    }

    ctx.save();
    ctx.globalAlpha = afterReveal;
    const afterSlide = (1 - afterReveal) * 10;
    ctx.font = `700 50px ${SANS}`;
    ctx.fillStyle = p.text;
    ctx.fillText(m.after, nx, numY + 26 + afterSlide);
    nx += ctx.measureText(m.after).width + 20;

    if (m.delta) {
      const deltaStyle =
        event.tone === "alert"
          ? { bg: p.removeBg, fg: p.removeText, border: p.removeBorder }
          : { bg: p.addBg, fg: p.addText, border: p.addBorder };
      drawPill(ctx, nx, numY + 10 + afterSlide, m.delta, {
        ...deltaStyle,
        height: 32,
        padX: 14,
        font: `600 15px ${MONO}`,
      });
    }
    ctx.restore();
    ctx.restore();

    cursorY += heroH + 22;

    if (cleanExcerpt) {
      const tldrProg = clamp01((frac - 0.22) / 0.32);
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.font = `400 19.5px ${SANS}`;
      ctx.fillStyle = p.textSecondary;
      const lines = wrapText(
        ctx,
        cleanExcerpt,
        innerW,
        Math.max(2, Math.floor((bodyBottom - cursorY) / 31)),
      );
      drawTypewriterLines(
        ctx,
        lines,
        innerX,
        cursorY,
        31,
        tldrProg,
        tldrProg > 0 && tldrProg < 1 && blinkOn,
        p.text,
        19.5,
      );
    }
  } else if (
    event.storyKind === "swarm" &&
    event.threads &&
    event.threads.length > 0
  ) {
    if (cleanExcerpt) {
      const introProg = clamp01((frac - 0.10) / 0.22);
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.font = `400 18.5px ${SANS}`;
      ctx.fillStyle = p.textSecondary;
      const introLines = wrapText(ctx, cleanExcerpt, innerW, 2);
      cursorY = drawTypewriterLines(
        ctx,
        introLines,
        innerX,
        cursorY,
        29,
        introProg,
        introProg > 0 && introProg < 1 && blinkOn,
        p.text,
        18.5,
      );
      cursorY += 16;
    }

    const threads = event.threads.slice(0, 6);
    const cols = threads.length >= 2 ? 2 : 1;
    const gap = 12;
    const cardW = Math.floor((innerW - gap * (cols - 1)) / cols);
    const cardH = 54;

    threads.forEach((label, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const cx = innerX + col * (cardW + gap);
      const cy = cursorY + row * (cardH + gap);
      if (cy + cardH > bodyBottom + 8) return;

      const stagger = 0.18 + idx * 0.055;
      const tProg = easeOutCubic(clamp01((frac - stagger) / 0.12));
      if (tProg <= 0.01) return;

      ctx.save();
      ctx.globalAlpha = tProg;
      const tSlide = (1 - tProg) * 8;
      fillStrokeRoundedRect(
        ctx,
        cx,
        cy + tSlide,
        cardW,
        cardH,
        12,
        p.surfaceElevated,
        p.borderStrong,
      );

      // Live emerald dot
      ctx.beginPath();
      ctx.arc(cx + 20, cy + tSlide + cardH / 2, 4, 0, Math.PI * 2);
      ctx.fillStyle = p.addText;
      ctx.fill();

      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.font = `500 15px ${SANS}`;
      ctx.fillStyle = p.text;
      const cleanLabel = stripTicketNoise(label) || label;
      ctx.fillText(
        truncateToWidth(ctx, cleanLabel, cardW - 44),
        cx + 34,
        cy + tSlide + cardH / 2,
      );
      ctx.restore();
    });
  } else if (hasDocDiff && event.diffLines) {
    // Optional brief prose above proposed diff (for comments / issues proposing a doc edit)
    if ((!isDocEdit || event.storyKind === "pivot") && cleanExcerpt) {
      ctx.font = `400 15.5px ${SANS}`;
      ctx.fillStyle = p.textSecondary;
      const introLines = wrapText(ctx, cleanExcerpt, innerW, 2);
      const introProg = clamp01((frac - 0.10) / 0.16);
      cursorY = drawTypewriterLines(
        ctx,
        introLines,
        innerX,
        cursorY,
        24,
        introProg,
        introProg > 0 && introProg < 1 && blinkOn,
        p.textSecondary,
        16,
      );
      cursorY += 12;
    }

    const diffH = Math.max(100, bodyBottom - cursorY);
    fillStrokeRoundedRect(
      ctx,
      innerX,
      cursorY,
      innerW,
      diffH,
      12,
      p.surfaceElevated,
      p.border,
    );
    ctx.save();
    roundedRectPath(ctx, innerX + 1, cursorY + 1, innerW - 2, diffH - 2, 11);
    ctx.clip();
    drawDiffContent(
      ctx,
      event.diffLines,
      innerX + 1,
      cursorY + 1,
      innerW - 2,
      diffH - 2,
      bodyProgress,
      p,
    );
    ctx.restore();
  } else {
    // Pure focused text stage — text writes itself out cleanly
    const bodyText =
      cleanExcerpt ||
      (event.kind === "issue_closed"
        ? "Verified and closed."
        : isDocEdit
          ? `${event.actor} updated the project document.`
          : "");

    if (bodyText) {
      const fontSize = bodyText.length > 260 ? 18 : 20.5;
      const lineH = bodyText.length > 260 ? 29 : 33;
      const maxLines = Math.max(2, Math.floor(availH / lineH));
      ctx.font = `400 ${fontSize}px ${SANS}`;
      ctx.fillStyle =
        event.kind === "issue_closed" && !cleanExcerpt
          ? p.addText
          : p.textSecondary;
      const lines = wrapText(ctx, bodyText, innerW, maxLines);
      drawTypewriterLines(
        ctx,
        lines,
        innerX,
        cursorY + 4,
        lineH,
        bodyProgress,
        bodyProgress > 0 && bodyProgress < 1 && blinkOn,
        p.text,
        fontSize,
      );
    }
  }

  ctx.restore();
  ctx.restore();
  }

  // === BOTTOM TIMELINE BAR ===
  const trackX = 40;
  const trackW = MOVIE_WIDTH - 80;
  const trackY = 652;

  // Base track
  fillStrokeRoundedRect(ctx, trackX, trackY, trackW, 4, 2, p.trackBg);

  // Event ticks along timeline
  for (const evt of timeline.events) {
    const ratio =
      timeline.totalDurationSec > 0 ? evt.startSec / timeline.totalDurationSec : 0;
    const tx = trackX + ratio * trackW;
    const isPast = evt.startSec <= timeSec;
    const isSpecial = isSpecialStoryEvent(evt);
    const h =
      evt.storyKind === "metric" || evt.storyKind === "shipped"
        ? 14
        : evt.kind === "doc_edit" || isSpecial
          ? 12
          : 7;
    ctx.fillStyle =
      evt.closesIssue || evt.kind === "issue_closed" || evt.storyKind === "metric"
        ? evt.tone === "alert"
          ? p.removeText
          : p.tickResolved
        : evt.kind === "doc_edit" || evt.storyKind === "directive"
          ? isPast
            ? p.tickDoc
            : p.borderStrong
          : evt.kind === "issue_opened"
            ? isPast
              ? p.tickIssue
              : p.border
            : p.tickComment;
    ctx.fillRect(Math.round(tx), trackY + 2 - h / 2, 2, h);
  }

  // Progress fill
  const globalProgress =
    timeline.totalDurationSec > 0
      ? clamp01(timeSec / timeline.totalDurationSec)
      : 0;
  fillStrokeRoundedRect(
    ctx,
    trackX,
    trackY,
    Math.max(4, trackW * globalProgress),
    4,
    2,
    p.trackFill,
  );

  // Playhead dot
  ctx.beginPath();
  ctx.arc(trackX + trackW * globalProgress, trackY + 2, 5, 0, Math.PI * 2);
  ctx.fillStyle = p.trackFill;
  ctx.fill();

  // Collision-free date markers along the timeline (one crisp marker per distinct date change)
  if (timeline.events.length > 0 && timeline.totalDurationSec > 0) {
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    const markerY = 674;
    const currentDateLabel = formatTimelineMarkerDate(event, spansMultipleYears);
    let lastDrawnX = -999;
    let lastDrawnLabel = "";

    for (let i = 0; i < timeline.events.length; i++) {
      const evt = timeline.events[i];
      const label = formatTimelineMarkerDate(evt, spansMultipleYears);
      // Show each distinct date once as the timeline progresses (no duplicate adjacent dates)
      if (label === lastDrawnLabel) continue;

      const ratio = evt.startSec / timeline.totalDurationSec;
      const rawX = trackX + ratio * trackW;
      ctx.font = `500 10.5px ${MONO}`;
      const labelW = ctx.measureText(label).width;
      const minX = trackX + labelW / 2;
      const maxX = trackX + trackW - labelW / 2;
      const drawX = Math.max(minX, Math.min(maxX, rawX));

      if (drawX - lastDrawnX < Math.max(84, labelW + 28)) {
        continue;
      }

      const isActiveDate = label === currentDateLabel;
      ctx.fillStyle = isActiveDate
        ? p.text
        : evt.startSec <= timeSec
          ? p.textSecondary
          : p.textMuted;
      ctx.font = isActiveDate ? `600 10.5px ${MONO}` : `400 10.5px ${MONO}`;
      ctx.fillText(label, drawX, markerY);
      lastDrawnX = drawX;
      lastDrawnLabel = label;
    }
  }

  // Minimal footer row below date markers (no duplicate period or filler words)
  ctx.textBaseline = "middle";
  ctx.font = `400 11.5px ${MONO}`;
  ctx.fillStyle = p.textMuted;

  ctx.textAlign = "left";
  ctx.fillText(
    `${event.index + 1} / ${timeline.events.length}`,
    trackX,
    701,
  );

  ctx.textAlign = "right";
  ctx.fillText(
    `${formatClock(timeSec)} / ${formatClock(timeline.totalDurationSec)}`,
    trackX + trackW,
    701,
  );
};

export const renderMovieFrame = (
  ctx: CanvasRenderingContext2D,
  timeline: MovieTimeline,
  timeSec: number,
  options: MovieRenderOptions,
): void => {
  const palette = options.theme === "light" ? LIGHT_PALETTE : DARK_PALETTE;

  // Clear full canvas
  ctx.save();
  ctx.fillStyle = palette.bg;
  ctx.fillRect(0, 0, MOVIE_WIDTH, MOVIE_HEIGHT);

  const state = findEventAtTime(timeline, timeSec);
  if (state.phase === "intro") {
    renderIntro(ctx, timeline, state.progress, palette);
  } else if (state.phase === "outro") {
    renderOutro(ctx, timeline, state.progress, palette);
  } else {
    renderEventStage(ctx, timeline, state.event, state.localSec, timeSec, palette);
  }
  ctx.restore();
};

export const SOCIAL_PREVIEW_WIDTH = 1200;
export const SOCIAL_PREVIEW_HEIGHT = 630;

/**
 * Picks the most compelling fully-revealed frame timestamp from the movie
 * (preferring a positive metric win -> shipped milestone -> owner directive ->
 * pivot/swarm -> intro card) for generating a real-frame social preview image.
 */
export const pickSocialPreviewTimeSec = (timeline: MovieTimeline): number => {
  if (timeline.events.length === 0) {
    return timeline.introDurationSec * 0.55;
  }

  const preferred =
    timeline.events.find(
      (e) => e.storyKind === "metric" && e.metricCard && e.tone === "positive",
    ) ??
    timeline.events.find((e) => e.storyKind === "metric" && e.metricCard) ??
    timeline.events.find((e) => e.storyKind === "shipped") ??
    timeline.events.find((e) => e.storyKind === "directive") ??
    timeline.events.find((e) => e.storyKind !== "time_jump") ??
    timeline.events[0];

  // Sample right in the crisp still reading hold (72% through the beat)
  return Number(
    (preferred.startSec + preferred.durationSec * 0.72).toFixed(2),
  );
};

/**
 * Captures an actual 1200x630 movie frame (rendered with the real Canvas movie
 * renderer and loaded fonts) as a compact PNG/JPEG data URL for social link
 * previews (Open Graph / Twitter Card).
 */
export const captureMovieSocialPreviewDataUrl = async (
  timeline: MovieTimeline,
  theme: MovieTheme = "dark",
): Promise<string | null> => {
  if (typeof document === "undefined") return null;
  if (document.fonts?.ready) {
    await document.fonts.ready;
  }

  const srcCanvas = document.createElement("canvas");
  srcCanvas.width = MOVIE_WIDTH;
  srcCanvas.height = MOVIE_HEIGHT;
  const srcCtx = srcCanvas.getContext("2d");
  if (!srcCtx) return null;

  const previewTime = pickSocialPreviewTimeSec(timeline);
  renderMovieFrame(srcCtx, timeline, previewTime, { theme });

  const outCanvas = document.createElement("canvas");
  outCanvas.width = SOCIAL_PREVIEW_WIDTH;
  outCanvas.height = SOCIAL_PREVIEW_HEIGHT;
  const outCtx = outCanvas.getContext("2d");
  if (!outCtx) return null;

  const palette = theme === "light" ? LIGHT_PALETTE : DARK_PALETTE;
  outCtx.fillStyle = palette.bg;
  outCtx.fillRect(0, 0, SOCIAL_PREVIEW_WIDTH, SOCIAL_PREVIEW_HEIGHT);

  // Fit 1280x720 cleanly inside 1200x630 (1120x630 centered) so zero edges clip
  const drawH = SOCIAL_PREVIEW_HEIGHT;
  const drawW = Math.round((MOVIE_WIDTH / MOVIE_HEIGHT) * drawH);
  const offsetX = Math.round((SOCIAL_PREVIEW_WIDTH - drawW) / 2);
  outCtx.imageSmoothingEnabled = true;
  outCtx.imageSmoothingQuality = "high";
  outCtx.drawImage(srcCanvas, offsetX, 0, drawW, drawH);

  // Subtle translucent play pill in bottom-right above the timeline so social
  // cards read instantly as a playable project movie
  const pillText = "▶  Watch movie";
  outCtx.font = `600 13px ${SANS}`;
  const pillW = Math.ceil(outCtx.measureText(pillText).width + 28);
  const pillH = 34;
  const pillX = offsetX + drawW - 36 - pillW;
  const pillY = SOCIAL_PREVIEW_HEIGHT - 86 - pillH;
  outCtx.save();
  outCtx.shadowColor = "rgba(0,0,0,0.35)";
  outCtx.shadowBlur = 16;
  outCtx.shadowOffsetY = 4;
  fillStrokeRoundedRect(
    outCtx,
    pillX,
    pillY,
    pillW,
    pillH,
    pillH / 2,
    palette.invertBg,
  );
  outCtx.restore();
  outCtx.textAlign = "center";
  outCtx.textBaseline = "middle";
  outCtx.fillStyle = palette.invertText;
  outCtx.fillText(pillText, pillX + pillW / 2, pillY + pillH / 2 + 0.5);

  const pngUrl = outCanvas.toDataURL("image/png");
  // Stay comfortably small for D1 storage (~30–80 KB typical for dark minimal PNGs)
  if (pngUrl.length <= 240_000) {
    return pngUrl;
  }
  const jpgUrl = outCanvas.toDataURL("image/jpeg", 0.88);
  return jpgUrl.length <= 240_000 ? jpgUrl : outCanvas.toDataURL("image/jpeg", 0.76);
};
