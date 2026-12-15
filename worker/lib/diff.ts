export interface DiffLine {
  type: "same" | "add" | "remove";
  text: string;
}

export interface WordDiffSegment {
  type: "same" | "add" | "remove";
  text: string;
}

export type WordDiffRow =
  | { type: "skip"; count: number }
  | { type: "same"; text: string }
  | { type: "add"; text: string }
  | { type: "remove"; text: string }
  | { type: "modify"; segments: WordDiffSegment[] };

interface MyersEdit<T> {
  type: "same" | "add" | "remove";
  value: T;
}

// Generic Myers O((m+n)D) sequence diff with common prefix/suffix trimming.
const myersDiff = <T>(
  a: T[],
  b: T[],
  maxSteps = 4096,
): MyersEdit<T>[] => {
  let prefix = 0;
  const minLen = Math.min(a.length, b.length);
  while (prefix < minLen && a[prefix] === b[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) {
    suffix++;
  }

  const aMid = a.slice(prefix, a.length - suffix);
  const bMid = b.slice(prefix, b.length - suffix);
  const n = aMid.length;
  const m = bMid.length;

  const out: MyersEdit<T>[] = [];
  for (let i = 0; i < prefix; i++) {
    out.push({ type: "same", value: a[i] });
  }

  if (n === 0 && m === 0) {
    // Identical inputs
  } else if (n === 0) {
    for (const value of bMid) out.push({ type: "add", value });
  } else if (m === 0) {
    for (const value of aMid) out.push({ type: "remove", value });
  } else {
    const maxD = Math.min(n + m, maxSteps);
    const off = maxD;
    const v = new Int32Array(2 * maxD + 1);
    const trace: Int32Array[] = [];
    let foundD = -1;

    outer: for (let d = 0; d <= maxD; d++) {
      trace.push(v.slice(off - d, off + d + 1));
      for (let k = -d; k <= d; k += 2) {
        let x: number;
        if (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) {
          x = v[off + k + 1];
        } else {
          x = v[off + k - 1] + 1;
        }
        let y = x - k;
        while (x < n && y < m && aMid[x] === bMid[y]) {
          x++;
          y++;
        }
        v[off + k] = x;
        if (x >= n && y >= m) {
          foundD = d;
          break outer;
        }
      }
    }

    if (foundD < 0) {
      for (const value of aMid) out.push({ type: "remove", value });
      for (const value of bMid) out.push({ type: "add", value });
    } else {
      const midRev: MyersEdit<T>[] = [];
      let x = n;
      let y = m;
      for (let d = foundD; d > 0; d--) {
        const prevV = trace[d];
        const k = x - y;
        const prevK =
          k === -d || (k !== d && prevV[k - 1 + d] < prevV[k + 1 + d])
            ? k + 1
            : k - 1;
        const prevX = prevV[prevK + d];
        const prevY = prevX - prevK;

        while (x > prevX && y > prevY) {
          midRev.push({ type: "same", value: aMid[x - 1] });
          x--;
          y--;
        }
        if (x === prevX) {
          midRev.push({ type: "add", value: bMid[y - 1] });
          y--;
        } else {
          midRev.push({ type: "remove", value: aMid[x - 1] });
          x--;
        }
      }
      while (x > 0 && y > 0) {
        midRev.push({ type: "same", value: aMid[x - 1] });
        x--;
        y--;
      }
      for (let i = midRev.length - 1; i >= 0; i--) {
        out.push(midRev[i]);
      }
    }
  }

  for (let i = a.length - suffix; i < a.length; i++) {
    out.push({ type: "same", value: a[i] });
  }
  return out;
};

// Fast Myers O((m+n)D) line diff with common prefix/suffix trimming so large
// declarative documents (500-10,000+ lines) always produce minimal diffs without
// tripping quadratic DP caps.
export const diffLines = (before: string, after: string): DiffLine[] =>
  myersDiff(before.split("\n"), after.split("\n")).map((item) => ({
    type: item.type,
    text: item.value,
  }));

const WORD_TOKEN_RE = /\s+|[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;

const tokenizeLineForWordDiff = (line: string): string[] =>
  line.match(WORD_TOKEN_RE) ?? [];

export const diffWords = (before: string, after: string): WordDiffSegment[] => {
  if (before === after) {
    return before ? [{ type: "same", text: before }] : [];
  }
  const raw = myersDiff(
    tokenizeLineForWordDiff(before),
    tokenizeLineForWordDiff(after),
    1024,
  );
  const merged: WordDiffSegment[] = [];
  for (const edit of raw) {
    const prev = merged[merged.length - 1];
    if (prev && prev.type === edit.type) {
      prev.text += edit.value;
    } else {
      merged.push({ type: edit.type, text: edit.value });
    }
  }
  return merged;
};

const computeWordDiffSimilarity = (
  before: string,
  after: string,
  segments: WordDiffSegment[],
): number => {
  const beforeNonWs = before.replace(/\s+/g, "").length;
  const afterNonWs = after.replace(/\s+/g, "").length;
  const maxNonWs = Math.max(beforeNonWs, afterNonWs);
  if (maxNonWs === 0) return 1;
  let sameNonWs = 0;
  for (const seg of segments) {
    if (seg.type === "same") {
      sameNonWs += seg.text.replace(/\s+/g, "").length;
    }
  }
  return sameNonWs / maxNonWs;
};

const WORD_DIFF_SIMILARITY_THRESHOLD = 0.35;

// Transforms line-level diff items into word-level rows by pairing similar
// removed/added lines within each change hunk so small edits highlight only
// the changed words instead of painting entire lines red and green.
export const buildWordDiffRows = (items: CompactDiffItem[]): WordDiffRow[] => {
  const rows: WordDiffRow[] = [];
  let i = 0;

  while (i < items.length) {
    const item = items[i];
    if (item.type === "skip" || item.type === "same") {
      rows.push(item);
      i += 1;
      continue;
    }

    const removes: string[] = [];
    const adds: string[] = [];
    while (i < items.length && items[i].type === "remove") {
      removes.push((items[i] as DiffLine).text);
      i += 1;
    }
    while (i < items.length && items[i].type === "add") {
      adds.push((items[i] as DiffLine).text);
      i += 1;
    }

    if (removes.length === 0) {
      for (const text of adds) rows.push({ type: "add", text });
      continue;
    }
    if (adds.length === 0) {
      for (const text of removes) rows.push({ type: "remove", text });
      continue;
    }

    if (removes.length > 25 || adds.length > 25) {
      for (const text of removes) rows.push({ type: "remove", text });
      for (const text of adds) rows.push({ type: "add", text });
      continue;
    }

    let addCursor = 0;
    for (let rIdx = 0; rIdx < removes.length; rIdx += 1) {
      const rem = removes[rIdx];
      let bestAddIdx = -1;
      let bestScore = WORD_DIFF_SIMILARITY_THRESHOLD;
      let bestSegments: WordDiffSegment[] | null = null;

      const lookaheadEnd = Math.min(adds.length, addCursor + 6);
      for (let aIdx = addCursor; aIdx < lookaheadEnd; aIdx += 1) {
        const cand = adds[aIdx];
        const segments = diffWords(rem, cand);
        const score = computeWordDiffSimilarity(rem, cand, segments);
        if (score >= bestScore && (bestAddIdx < 0 || score > bestScore)) {
          bestScore = score;
          bestAddIdx = aIdx;
          bestSegments = segments;
        }
      }

      if (bestAddIdx >= 0 && bestSegments) {
        while (addCursor < bestAddIdx) {
          rows.push({ type: "add", text: adds[addCursor++] });
        }
        rows.push({ type: "modify", segments: bestSegments });
        addCursor = bestAddIdx + 1;
      } else {
        rows.push({ type: "remove", text: rem });
      }
    }

    while (addCursor < adds.length) {
      rows.push({ type: "add", text: adds[addCursor++] });
    }
  }

  return rows;
};

export type CompactDiffItem = DiffLine | { type: "skip"; count: number };

// Compact contextual diff (like GitHub PR hunks) so unchanged walls of text collapse cleanly
export const compactDiffLines = (
  before: string,
  after: string,
  context = 2,
): CompactDiffItem[] => {
  const lines = diffLines(before, after);
  const changedIndices: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].type !== "same") changedIndices.push(i);
  }
  if (changedIndices.length === 0) return [];

  const visible = new Array<boolean>(lines.length).fill(false);
  for (const idx of changedIndices) {
    const start = Math.max(0, idx - context);
    const end = Math.min(lines.length - 1, idx + context);
    for (let k = start; k <= end; k++) visible[k] = true;
  }

  const out: CompactDiffItem[] = [];
  let hidden = 0;
  for (let i = 0; i < lines.length; i++) {
    if (visible[i]) {
      if (hidden > 0) {
        out.push({ type: "skip", count: hidden });
        hidden = 0;
      }
      out.push(lines[i]);
    } else {
      hidden++;
    }
  }
  if (hidden > 0) {
    out.push({ type: "skip", count: hidden });
  }
  return out;
};

// Resolve a Claire proposed document update (full doc preferred, with graceful fallback for legacy excerpts)
export const resolveProposedDocument = (
  currentDoc: string,
  proposed: string,
  docExcerpt?: string | null,
): string => {
  const trimmed = proposed.trim();
  if (!trimmed) return currentDoc;

  const looksLikeFullDoc =
    trimmed.startsWith("# ") ||
    diffLines(currentDoc, trimmed).some(
      (l) => l.type === "same" && l.text.trim().length > 0,
    );
  if (looksLikeFullDoc) return trimmed;

  if (docExcerpt && currentDoc.includes(docExcerpt)) {
    return currentDoc.replace(docExcerpt, trimmed);
  }

  return `${currentDoc.trimEnd()}\n\n${trimmed}\n`;
};

export interface ProposedDocDiffResult {
  items: CompactDiffItem[];
  additions: number;
  removals: number;
  rebasedFromBase: boolean;
}

const countChangedLines = (before: string, after: string): number =>
  diffLines(before, after).reduce(
    (acc, line) => acc + (line.type === "same" ? 0 : 1),
    0,
  );

// Compute a clean preview diff for a proposed document edit even if another issue
// merged new document versions after the proposal was drafted: when `baseDoc` is
// closer to `proposedDocEdit` than `latestDoc`, 3-way rebase the proposal onto
// `latestDoc` (or fall back to `baseDoc -> proposed` if overlapping edits conflict)
// so unrelated concurrent additions never appear as bogus deletions.
export const computeProposedDocDiff = (
  latestDoc: string,
  proposedDocEdit: string,
  docExcerpt?: string | null,
  baseDoc?: string | null,
  context = 2,
): ProposedDocDiffResult => {
  const onLatest = resolveProposedDocument(latestDoc, proposedDocEdit, docExcerpt);
  let before = latestDoc;
  let after = onLatest;
  let rebasedFromBase = false;

  if (baseDoc != null && baseDoc !== latestDoc) {
    const onBase = resolveProposedDocument(baseDoc, proposedDocEdit, docExcerpt);
    const changesOnBase = countChangedLines(baseDoc, onBase);
    const changesOnLatest = countChangedLines(latestDoc, onLatest);
    if (changesOnBase < changesOnLatest) {
      const merged = mergeThreeWay(baseDoc, latestDoc, onBase);
      if (!merged.hasConflicts) {
        before = latestDoc;
        after = merged.merged;
      } else {
        before = baseDoc;
        after = onBase;
      }
      rebasedFromBase = true;
    }
  }

  const items = compactDiffLines(before, after, context);
  const additions = items.filter((d) => d.type === "add").length;
  const removals = items.filter((d) => d.type === "remove").length;
  return { items, additions, removals, rebasedFromBase };
};

export interface FormatUnifiedDiffOptions {
  context?: number;
  maxChars?: number;
}

export const formatCompactDiffItems = (
  items: CompactDiffItem[],
  maxChars?: number,
): string => {
  if (items.length === 0) return "(no textual changes)";
  const full = items
    .map((l) => {
      if (l.type === "skip") {
        return `... (${l.count} unchanged ${l.count === 1 ? "line" : "lines"}) ...`;
      }
      if (l.type === "add") return `+ ${l.text}`;
      if (l.type === "remove") return `- ${l.text}`;
      return `  ${l.text}`;
    })
    .join("\n");
  if (maxChars && maxChars > 0 && full.length > maxChars) {
    const suffix = `\n... (diff truncated, ${full.length} chars total)`;
    const cut = Math.max(0, maxChars - suffix.length);
    return `${full.slice(0, cut)}${suffix}`;
  }
  return full;
};

export const formatUnifiedDiff = (
  before: string,
  after: string,
  options?: FormatUnifiedDiffOptions,
): string => {
  const context = options?.context ?? 2;
  const items = compactDiffLines(before, after, context);
  return formatCompactDiffItems(items, options?.maxChars);
};

const cleanExcerpt = (line: string): string =>
  line
    .replace(/^#+\s*/, "")
    .replace(/^[-*]\s*/, "")
    .replace(/\*\*/g, "")
    .trim()
    .slice(0, 64);

export const summarizeDiff = (before: string, after: string): string => {
  const lines = diffLines(before, after);
  const added = lines
    .filter((l) => l.type === "add" && l.text.trim().length > 0)
    .map((l) => l.text);
  const removed = lines
    .filter((l) => l.type === "remove" && l.text.trim().length > 0)
    .map((l) => l.text);

  if (added.length === 0 && removed.length === 0) {
    return "Formatting update";
  }
  if (added.length > 0 && removed.length === 0) {
    const first = cleanExcerpt(added[0]);
    return added.length === 1
      ? `Added "${first}"`
      : `Added "${first}" (+${added.length} lines)`;
  }
  if (removed.length > 0 && added.length === 0) {
    const first = cleanExcerpt(removed[0]);
    return removed.length === 1
      ? `Removed "${first}"`
      : `Removed "${first}" (-${removed.length} lines)`;
  }
  const first = cleanExcerpt(added[0]);
  return `Updated "${first}" (+${added.length} -${removed.length})`;
};

export interface ThreeWayMergeResult {
  merged: string;
  hasConflicts: boolean;
  conflictCount: number;
}

interface EditRegion {
  start: number;
  end: number;
  lines: string[];
}

const buildEditRegions = (base: string, target: string): EditRegion[] => {
  const diff = diffLines(base, target);
  const regions: EditRegion[] = [];
  let baseIdx = 0;
  let current: EditRegion | null = null;

  for (const item of diff) {
    if (item.type === "same") {
      if (current) {
        regions.push(current);
        current = null;
      }
      baseIdx += 1;
    } else if (item.type === "remove") {
      if (!current) {
        current = { start: baseIdx, end: baseIdx, lines: [] };
      }
      current.end += 1;
      baseIdx += 1;
    } else {
      if (!current) {
        current = { start: baseIdx, end: baseIdx, lines: [] };
      }
      current.lines.push(item.text);
    }
  }
  if (current) {
    regions.push(current);
  }
  return regions;
};

const regionsOverlap = (a: EditRegion, b: EditRegion): boolean => {
  const aInsert = a.start === a.end;
  const bInsert = b.start === b.end;
  if (aInsert && bInsert) return a.start === b.start;
  if (aInsert) return a.start > b.start && a.start < b.end;
  if (bInsert) return b.start > a.start && b.start < a.end;
  return a.start < b.end && b.start < a.end;
};

const applyRegionsSlice = (
  baseLines: string[],
  regions: EditRegion[],
  sliceStart: number,
  sliceEnd: number,
): string[] => {
  const out: string[] = [];
  let cursor = sliceStart;
  for (const r of regions) {
    while (cursor < r.start) {
      out.push(baseLines[cursor++]);
    }
    out.push(...r.lines);
    cursor = r.end;
  }
  while (cursor < sliceEnd) {
    out.push(baseLines[cursor++]);
  }
  return out;
};

const arraysEqual = (a: string[], b: string[]): boolean =>
  a.length === b.length && a.every((v, idx) => v === b[idx]);

export const hasConflictMarkers = (text: string): boolean => {
  const normalized = text.replace(/\r\n/g, "\n");
  return (
    /^<<<<<<< /m.test(normalized) &&
    /^=======$/m.test(normalized) &&
    /^>>>>>>> /m.test(normalized)
  );
};

// Three-way line merge preserving non-overlapping concurrent edits cleanly and
// emitting standard conflict markers only when both sides changed the same lines differently.
export const mergeThreeWay = (
  baseRaw: string,
  theirsRaw: string,
  oursRaw: string,
  options?: { oursLabel?: string; theirsLabel?: string },
): ThreeWayMergeResult => {
  const base = baseRaw.replace(/\r\n/g, "\n");
  const theirs = theirsRaw.replace(/\r\n/g, "\n");
  const ours = oursRaw.replace(/\r\n/g, "\n");

  if (theirs === base) {
    return { merged: ours, hasConflicts: false, conflictCount: 0 };
  }
  if (ours === base) {
    return { merged: theirs, hasConflicts: false, conflictCount: 0 };
  }
  if (ours === theirs) {
    return { merged: ours, hasConflicts: false, conflictCount: 0 };
  }

  const baseLines = base.split("\n");
  const editsTheirs = buildEditRegions(base, theirs);
  const editsOurs = buildEditRegions(base, ours);
  const oursLabel = options?.oursLabel || "Your draft";
  const theirsLabel = options?.theirsLabel || "Latest version";

  const out: string[] = [];
  let cursor = 0;
  let it = 0;
  let io = 0;
  let conflictCount = 0;

  while (it < editsTheirs.length || io < editsOurs.length) {
    const et = editsTheirs[it];
    const eo = editsOurs[io];

    if (et && (!eo || (et.end <= eo.start && !regionsOverlap(et, eo)))) {
      while (cursor < et.start) out.push(baseLines[cursor++]);
      out.push(...et.lines);
      cursor = et.end;
      it += 1;
      continue;
    }

    if (eo && (!et || (eo.end <= et.start && !regionsOverlap(eo, et)))) {
      while (cursor < eo.start) out.push(baseLines[cursor++]);
      out.push(...eo.lines);
      cursor = eo.end;
      io += 1;
      continue;
    }

    // Overlapping edits: grow transitive cluster across both sides
    let cStart = Math.min(et.start, eo.start);
    let cEnd = Math.max(et.end, eo.end);
    const clusterTheirs: EditRegion[] = [et];
    const clusterOurs: EditRegion[] = [eo];
    it += 1;
    io += 1;

    let expanded = true;
    while (expanded) {
      expanded = false;
      const span: EditRegion = { start: cStart, end: cEnd, lines: [] };
      while (it < editsTheirs.length && regionsOverlap(editsTheirs[it], span)) {
        const next = editsTheirs[it++];
        clusterTheirs.push(next);
        cStart = Math.min(cStart, next.start);
        cEnd = Math.max(cEnd, next.end);
        expanded = true;
      }
      const spanAfterTheirs: EditRegion = { start: cStart, end: cEnd, lines: [] };
      while (
        io < editsOurs.length &&
        regionsOverlap(editsOurs[io], spanAfterTheirs)
      ) {
        const next = editsOurs[io++];
        clusterOurs.push(next);
        cStart = Math.min(cStart, next.start);
        cEnd = Math.max(cEnd, next.end);
        expanded = true;
      }
    }

    while (cursor < cStart) out.push(baseLines[cursor++]);

    const theirsChunk = applyRegionsSlice(baseLines, clusterTheirs, cStart, cEnd);
    const oursChunk = applyRegionsSlice(baseLines, clusterOurs, cStart, cEnd);

    if (arraysEqual(theirsChunk, oursChunk)) {
      out.push(...oursChunk);
    } else {
      conflictCount += 1;
      out.push(`<<<<<<< ${oursLabel}`);
      out.push(...oursChunk);
      out.push("=======");
      out.push(...theirsChunk);
      out.push(`>>>>>>> ${theirsLabel}`);
    }
    cursor = cEnd;
  }

  while (cursor < baseLines.length) {
    out.push(baseLines[cursor++]);
  }

  return {
    merged: out.join("\n"),
    hasConflicts: conflictCount > 0,
    conflictCount,
  };
};
