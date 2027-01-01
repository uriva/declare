import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { charTimestampsToWords } from "./timestamps.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const AUDIO_DIR = path.join(ROOT, "public", "audio");
const PARTS_DIR = path.join(AUDIO_DIR, "_parts");
const configArg =
  process.argv.find((a) => a.startsWith("--config="))?.slice("--config=".length) ??
  "chapters.json";
const outArg =
  process.argv.find((a) => a.startsWith("--out="))?.slice("--out=".length) ??
  "timing.json";
const TIMING_PATH = path.join(ROOT, "src", outArg);
fs.mkdirSync(PARTS_DIR, { recursive: true });

const config = JSON.parse(fs.readFileSync(path.join(__dirname, configArg), "utf8"));
const FAL_KEY = process.env.FAL_KEY;
if (!FAL_KEY) throw new Error("FAL_KEY environment variable is required");

async function callFal(model, payload) {
  const res = await fetch(`https://fal.run/${model}`, {
    method: "POST",
    headers: {
      Authorization: `Key ${FAL_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`fal.ai ${model} failed (${res.status}): ${body.slice(0, 400)}`);
  }
  return res.json();
}

async function downloadFile(url, dest) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(dest, buf);
}

function probeDuration(filePath) {
  const out = execFileSync(
    "ffprobe",
    [
      "-v", "error",
      "-show_entries", "format=duration",
      "-of", "default=noprint_wrappers=1:nokey=1",
      filePath,
    ],
    { encoding: "utf8" },
  );
  return parseFloat(out.trim());
}

function sha(obj) {
  return crypto.createHash("sha256").update(JSON.stringify(obj)).digest("hex").slice(0, 16);
}

async function fetchParagraphTts(partId, text, prevText, nextText, voice) {
  const rawMp3 = path.join(PARTS_DIR, `${partId}.raw.mp3`);
  const cachePath = path.join(PARTS_DIR, `${partId}.cache.json`);
  const hash = sha({ text, voice });

  let timestamps = null;
  if (fs.existsSync(rawMp3) && fs.existsSync(cachePath)) {
    const cached = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    if (cached.hash === hash && cached.timestamps) {
      timestamps = cached.timestamps;
      console.log(`  [cache] ${partId}`);
    }
  }

  if (!timestamps) {
    console.log(`  [tts] ${partId} (${voice.voice} @ ${voice.speed}x)...`);
    const payload = {
      text,
      voice: voice.voice,
      stability: voice.stability,
      similarity_boost: voice.similarity_boost,
      speed: voice.speed,
      timestamps: true,
    };
    if (prevText) payload.previous_text = prevText.slice(-160);
    if (nextText) payload.next_text = nextText.slice(0, 160);

    const data = await callFal(voice.model, payload);
    await downloadFile(data.audio.url, rawMp3);
    timestamps = data.timestamps;
    fs.writeFileSync(cachePath, JSON.stringify({ hash, timestamps }, null, 2));
  }

  // Trim dead air cleanly to speech bounds [firstWord - 0.04s, lastWord + 0.08s]
  const rawDur = probeDuration(rawMp3);
  const rawWords = charTimestampsToWords(timestamps, text, 0, config.fps);
  const firstS = rawWords.length > 0 ? rawWords[0].startSec : 0;
  const lastE = rawWords.length > 0 ? rawWords[rawWords.length - 1].endSec : rawDur;
  const trimStart = Math.max(0, firstS - 0.04);
  const trimEnd = Math.min(rawDur, lastE + 0.08);
  const rawClipDur = Math.max(0.1, trimEnd - trimStart);

  const trimmedWav = path.join(PARTS_DIR, `${partId}.trimmed.wav`);
  execFileSync("ffmpeg", [
    "-y",
    "-v", "error",
    "-ss", trimStart.toFixed(4),
    "-t", rawClipDur.toFixed(4),
    "-i", rawMp3,
    "-ar", "48000",
    "-ac", "2",
    "-af", "highpass=f=75",
    trimmedWav,
  ]);

  const clipDur = probeDuration(trimmedWav);
  const scale = clipDur / rawClipDur;
  const trimmedWords = rawWords.map((w) => ({
    word: w.word,
    startSec: Math.max(0, (w.startSec - trimStart) * scale),
    endSec: Math.max(0.05, (w.endSec - trimStart) * scale),
  }));

  const leadPad = trimmedWords.length > 0 ? trimmedWords[0].startSec : 0;
  const trailPad = trimmedWords.length > 0 ? Math.max(0, clipDur - trimmedWords[trimmedWords.length - 1].endSec) : 0;

  return { trimmedWav, clipDur, words: trimmedWords, leadPad, trailPad };
}

function stitchChapterAudio(partClips, paragraphGapSec, outMp3) {
  if (partClips.length === 1) {
    execFileSync("ffmpeg", [
      "-y", "-v", "error",
      "-i", partClips[0].trimmedWav,
      "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "48000",
      outMp3,
    ]);
    return { offsets: [0], speechDur: partClips[0].clipDur };
  }

  // Deterministic speech-to-speech gap = paragraphGapSec between consecutive paragraphs
  const offsets = [0];
  let cursor = partClips[0].clipDur;
  for (let i = 1; i < partClips.length; i++) {
    const prevTrail = partClips[i - 1].trailPad;
    const nextLead = partClips[i].leadPad;
    const extraSilence = Math.max(0, paragraphGapSec - prevTrail - nextLead);
    const startSec = cursor + extraSilence;
    offsets.push(startSec);
    cursor = startSec + partClips[i].clipDur;
  }

  const inputs = [];
  const filterParts = [];
  const mixRefs = [];
  for (let i = 0; i < partClips.length; i++) {
    inputs.push("-i", partClips[i].trimmedWav);
    const delayMs = Math.round(offsets[i] * 1000);
    filterParts.push(`[${i}:a]adelay=${delayMs}|${delayMs}[a${i}]`);
    mixRefs.push(`[a${i}]`);
  }
  const filterGraph = `${filterParts.join(";")};${mixRefs.join("")}amix=inputs=${partClips.length}:duration=longest:dropout_transition=0:normalize=0[out]`;

  execFileSync("ffmpeg", [
    "-y", "-v", "error",
    ...inputs,
    "-filter_complex", filterGraph,
    "-map", "[out]",
    "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "48000",
    outMp3,
  ]);

  return { offsets, speechDur: probeDuration(outMp3) };
}

async function generateChapters() {
  const results = [];
  const { fps, transitionFrames, voice, chapters } = config;
  const paragraphGapSec = config.paragraphGapSec ?? 0.75;

  // Flatten paragraphs across chapters so previous_text / next_text flow cleanly
  const flatParagraphs = [];
  for (const ch of chapters) {
    const paras = Array.isArray(ch.paragraphs) ? ch.paragraphs : [ch.narration];
    for (let p = 0; p < paras.length; p++) {
      flatParagraphs.push({ chId: ch.id, pIdx: p, text: paras[p] });
    }
  }

  let flatCursor = 0;
  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const paras = Array.isArray(ch.paragraphs) ? ch.paragraphs : [ch.narration];
    console.log(`[chapter] ${ch.id} (${paras.length} paragraphs)`);

    const partClips = [];
    for (let p = 0; p < paras.length; p++) {
      const prevText = flatCursor > 0 ? flatParagraphs[flatCursor - 1].text : null;
      const nextText = flatCursor + 1 < flatParagraphs.length ? flatParagraphs[flatCursor + 1].text : null;
      const clip = await fetchParagraphTts(`${ch.id}-p${p + 1}`, paras[p], prevText, nextText, voice);
      partClips.push(clip);
      flatCursor++;
    }

    const mp3Path = path.join(AUDIO_DIR, `${ch.id}.mp3`);
    const { offsets, speechDur } = stitchChapterAudio(partClips, paragraphGapSec, mp3Path);

    // Build combined word timeline shifted by leadInSec + paragraph offset
    const words = [];
    const paragraphStartsSec = [];
    for (let p = 0; p < partClips.length; p++) {
      const base = ch.leadInSec + offsets[p];
      paragraphStartsSec.push(Number(base.toFixed(3)));
      for (const w of partClips[p].words) {
        const startSec = Number((base + w.startSec).toFixed(3));
        const endSec = Number((base + w.endSec).toFixed(3));
        words.push({
          word: w.word,
          startSec,
          endSec,
          startFrame: Math.round(startSec * fps),
          endFrame: Math.round(endSec * fps),
        });
      }
    }

    // Assert every intra-chapter paragraph gap is within ±0.08s of paragraphGapSec
    let wordOffset = 0;
    for (let p = 0; p < partClips.length - 1; p++) {
      const prevLast = words[wordOffset + partClips[p].words.length - 1];
      const nextFirst = words[wordOffset + partClips[p].words.length];
      const measuredGap = nextFirst.startSec - prevLast.endSec;
      console.log(`    gap p${p + 1}->p${p + 2}: ${measuredGap.toFixed(3)}s (target ${paragraphGapSec}s)`);
      if (Math.abs(measuredGap - paragraphGapSec) > 0.08) {
        throw new Error(`Paragraph gap out of tolerance in ${ch.id}: ${measuredGap.toFixed(3)}s`);
      }
      wordOffset += partClips[p].words.length;
    }

    const isLast = i === chapters.length - 1;
    // Compensate for TransitionSeries overlap so transition never eats into tailSec + next leadInSec!
    const extraTransitionSec = isLast ? config.endCardTransitionFrames / fps : transitionFrames / fps;
    const totalSec = ch.leadInSec + speechDur + ch.tailSec + extraTransitionSec;
    const durationFrames = Math.ceil(totalSec * fps);

    results.push({
      id: ch.id,
      title: ch.title,
      narration: paras.join("\n\n"),
      paragraphs: paras,
      paragraphStartsSec,
      audio: `audio/${ch.id}.mp3`,
      leadInSec: ch.leadInSec,
      leadInFrames: Math.round(ch.leadInSec * fps),
      speechSec: Number(speechDur.toFixed(3)),
      durationFrames,
      durationSec: Number((durationFrames / fps).toFixed(3)),
      words,
    });
    console.log(`  -> speech=${speechDur.toFixed(2)}s, total=${(durationFrames / fps).toFixed(2)}s (${durationFrames}f), words=${words.length}`);
  }

  // Assert inter-chapter true speech gaps (accounting for TransitionSeries overlap)
  let sceneStartSec = 0;
  for (let i = 0; i < results.length - 1; i++) {
    const cur = results[i];
    const next = results[i + 1];
    const nextSceneStartSec = sceneStartSec + cur.durationFrames / fps - transitionFrames / fps;
    const prevLastWordGlobal = sceneStartSec + cur.words[cur.words.length - 1].endSec;
    const nextFirstWordGlobal = nextSceneStartSec + next.words[0].startSec;
    const chapterGap = nextFirstWordGlobal - prevLastWordGlobal;
    console.log(`[chapter-gap] ${cur.id} -> ${next.id}: ${chapterGap.toFixed(3)}s`);
    sceneStartSec = nextSceneStartSec;
  }

  return results;
}

async function generateMusic() {
  const mp3Path = path.join(AUDIO_DIR, "music-bed.mp3");
  const cachePath = path.join(AUDIO_DIR, "music-bed.cache.json");
  const hash = sha(config.music);
  if (fs.existsSync(mp3Path) && fs.existsSync(cachePath)) {
    const cached = JSON.parse(fs.readFileSync(cachePath, "utf8"));
    if (cached.hash === hash) {
      console.log("[cache] music-bed.mp3");
      return "audio/music-bed.mp3";
    }
  }
  console.log(`[music] Generating studio music bed via ${config.music.model}...`);
  const data = await callFal(config.music.model, {
    prompt: config.music.prompt,
    music_length_ms: config.music.music_length_ms,
    force_instrumental: true,
  });
  await downloadFile(data.audio.url, mp3Path);
  fs.writeFileSync(cachePath, JSON.stringify({ hash }, null, 2));
  console.log(`  -> music-bed.mp3 (${probeDuration(mp3Path).toFixed(2)}s)`);
  return "audio/music-bed.mp3";
}

async function generateSfx() {
  const sfxMap = {};
  for (const item of config.sfx) {
    const mp3Path = path.join(AUDIO_DIR, `sfx-${item.id}.mp3`);
    const cachePath = path.join(AUDIO_DIR, `sfx-${item.id}.cache.json`);
    const hash = sha(item);
    if (fs.existsSync(mp3Path) && fs.existsSync(cachePath)) {
      const cached = JSON.parse(fs.readFileSync(cachePath, "utf8"));
      if (cached.hash === hash) {
        console.log(`[cache] sfx-${item.id}.mp3`);
        sfxMap[item.id] = `audio/sfx-${item.id}.mp3`;
        continue;
      }
    }
    console.log(`[sfx] Generating sfx-${item.id}.mp3...`);
    const data = await callFal("fal-ai/elevenlabs/sound-effects/v2", {
      text: item.prompt,
      duration_seconds: item.duration_seconds,
      prompt_influence: 0.45,
    });
    await downloadFile(data.audio.url, mp3Path);
    fs.writeFileSync(cachePath, JSON.stringify({ hash }, null, 2));
    sfxMap[item.id] = `audio/sfx-${item.id}.mp3`;
  }
  return sfxMap;
}

const [scenes, music, sfx] = await Promise.all([
  generateChapters(),
  generateMusic(),
  generateSfx(),
]);

const { fps, transitionFrames, endCardTransitionFrames, endCardFrames } = config;
const sumSceneFrames = scenes.reduce((acc, s) => acc + s.durationFrames, 0);
const overlapFrames = (scenes.length - 1) * transitionFrames + endCardTransitionFrames;
const totalFrames = sumSceneFrames + endCardFrames - overlapFrames;
const totalSec = Number((totalFrames / fps).toFixed(2));

const timing = {
  fps,
  width: 1920,
  height: 1080,
  transitionFrames,
  endCardTransitionFrames,
  endCardFrames,
  totalFrames,
  totalSec,
  music,
  sfx,
  scenes,
};

fs.writeFileSync(TIMING_PATH, JSON.stringify(timing, null, 2));
console.log(`\nWrote ${TIMING_PATH}`);
console.log(`TOTAL VIDEO DURATION: ${totalSec}s (${totalFrames} frames @ ${fps}fps)`);
