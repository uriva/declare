import rawTiming from "./timing.json";

export interface WordCue {
  word: string;
  startSec: number;
  endSec: number;
  startFrame: number;
  endFrame: number;
}

export interface SceneTiming {
  id: string;
  title: string;
  narration: string;
  audio: string;
  leadInSec: number;
  leadInFrames: number;
  speechSec: number;
  durationFrames: number;
  durationSec: number;
  words: WordCue[];
}

export interface TimingData {
  fps: number;
  width: number;
  height: number;
  transitionFrames: number;
  endCardTransitionFrames: number;
  endCardFrames: number;
  totalFrames: number;
  totalSec: number;
  music: string;
  sfx: Record<string, string>;
  scenes: SceneTiming[];
}

export const TIMING = rawTiming as TimingData;

export function getScene(id: string): SceneTiming {
  const found = TIMING.scenes.find((s) => s.id === id);
  if (!found) throw new Error(`Scene timing not found: ${id}`);
  return found;
}

export function cueFrame(
  scene: SceneTiming,
  pattern: RegExp,
  fallbackFraction = 0.5,
  occurrence = 0,
): number {
  let seen = 0;
  for (const w of scene.words) {
    if (pattern.test(w.word)) {
      if (seen === occurrence) return w.startFrame;
      seen++;
    }
  }
  return Math.round(scene.durationFrames * fallbackFraction);
}

export interface CaptionChunk {
  words: WordCue[];
  startFrame: number;
  endFrame: number;
}

/**
 * Group caption words into clean, readable <=58-char / <=10-word lines
 * and rebalance any 1-2 word orphan tail chunk with the preceding chunk.
 */
export function buildCaptionChunks(words: WordCue[]): CaptionChunk[] {
  if (words.length === 0) return [];
  const rawChunks: WordCue[][] = [];
  let cur: WordCue[] = [];
  let curLen = 0;

  for (const w of words) {
    const nextLen = cur.length === 0 ? w.word.length : curLen + 1 + w.word.length;
    const prevWord = cur.length > 0 ? cur[cur.length - 1] : null;
    const hitSentenceEnd =
      cur.length >= 4 && prevWord !== null && /[.?!]$/.test(prevWord.word);
    const hitParagraphPause =
      prevWord !== null && w.startSec - prevWord.endSec >= 0.45;
    if (cur.length > 0 && (hitParagraphPause || nextLen > 56 || cur.length >= 9 || hitSentenceEnd)) {
      rawChunks.push(cur);
      cur = [w];
      curLen = w.word.length;
    } else {
      cur.push(w);
      curLen = nextLen;
    }
  }
  if (cur.length > 0) rawChunks.push(cur);

  // Rebalance orphan 1-2 word trailing chunk evenly with previous chunk
  if (rawChunks.length >= 2) {
    const last = rawChunks[rawChunks.length - 1];
    if (last.length <= 2) {
      const prev = rawChunks[rawChunks.length - 2];
      const merged = [...prev, ...last];
      const split = Math.ceil(merged.length / 2);
      rawChunks[rawChunks.length - 2] = merged.slice(0, split);
      rawChunks[rawChunks.length - 1] = merged.slice(split);
    }
  }

  return rawChunks.map((chunk, idx) => {
    const startFrame = chunk[0].startFrame;
    const nextStart =
      idx + 1 < rawChunks.length ? rawChunks[idx + 1][0].startFrame : null;
    const naturalEnd = chunk[chunk.length - 1].endFrame + 10;
    const endFrame = nextStart !== null ? Math.min(naturalEnd, nextStart) : naturalEnd;
    return { words: chunk, startFrame, endFrame };
  });
}
