// Flatten multi-chunk ElevenLabs character timestamps and reconcile against source narration words.

function normalizeToken(s) {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

export function charTimestampsToWords(timestampBlocks, narration, leadInSec, fps) {
  const blocks = Array.isArray(timestampBlocks)
    ? timestampBlocks
    : timestampBlocks
      ? [timestampBlocks]
      : [];

  const chars = [];
  const starts = [];
  const ends = [];
  for (const b of blocks) {
    const ch = b?.characters ?? [];
    const st = b?.character_start_times_seconds ?? [];
    const en = b?.character_end_times_seconds ?? [];
    for (let i = 0; i < ch.length; i++) {
      chars.push(ch[i]);
      starts.push(st[i] ?? 0);
      ends.push(en[i] ?? 0);
    }
  }

  const rawWords = [];
  let cur = "";
  let wStart = null;
  let wEnd = null;

  for (let i = 0; i < chars.length; i++) {
    if (/\s/.test(chars[i])) {
      if (cur) {
        rawWords.push({ word: cur, start: wStart, end: wEnd });
        cur = "";
        wStart = null;
        wEnd = null;
      }
    } else {
      if (wStart === null) wStart = starts[i];
      wEnd = ends[i];
      cur += chars[i];
    }
  }
  if (cur) {
    rawWords.push({ word: cur, start: wStart, end: wEnd });
  }

  const expected = narration.trim().split(/\s+/);
  const reconciled = [];
  let rIdx = 0;

  for (let eIdx = 0; eIdx < expected.length; eIdx++) {
    const target = expected[eIdx];
    const targetNorm = normalizeToken(target);
    if (rIdx >= rawWords.length) {
      const prevEnd = reconciled.length > 0 ? reconciled[reconciled.length - 1].end : 0;
      reconciled.push({ word: target, start: prevEnd, end: prevEnd + 0.15 });
      continue;
    }

    let accNorm = normalizeToken(rawWords[rIdx].word);
    const start = rawWords[rIdx].start;
    let end = rawWords[rIdx].end;
    let consumed = 1;

    // Merge split tokens (e.g., "Safe" + "Script" or "chatbo" + "t") until matching expected word
    while (
      accNorm.length < targetNorm.length &&
      targetNorm.startsWith(accNorm) &&
      rIdx + consumed < rawWords.length
    ) {
      accNorm += normalizeToken(rawWords[rIdx + consumed].word);
      end = rawWords[rIdx + consumed].end;
      consumed++;
    }

    rIdx += consumed;
    reconciled.push({ word: target, start, end });
  }

  return reconciled.map((w) => {
    const startSec = Number((w.start + leadInSec).toFixed(3));
    const endSec = Number((Math.max(w.end, w.start + 0.05) + leadInSec).toFixed(3));
    return {
      word: w.word,
      startSec,
      endSec,
      startFrame: Math.round(startSec * fps),
      endFrame: Math.round(endSec * fps),
    };
  });
}
