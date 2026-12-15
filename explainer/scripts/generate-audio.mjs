import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { charTimestampsToWords } from "./timestamps.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const AUDIO_DIR = path.join(ROOT, "public", "audio");
const TIMING_PATH = path.join(ROOT, "src", "timing.json");
fs.mkdirSync(AUDIO_DIR, { recursive: true });

const config = JSON.parse(fs.readFileSync(path.join(__dirname, "chapters.json"), "utf8"));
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
  const out = execFileSync("ffprobe", [
    "-v", "error",
    "-show_entries", "format=duration",
    "-of", "default=noprint_wrappers=1:nokey=1",
    filePath,
  ], { encoding: "utf8" });
  return parseFloat(out.trim());
}

function sha(obj) {
  return crypto.createHash("sha256").update(JSON.stringify(obj)).digest("hex").slice(0, 16);
}

async function generateChapters() {
  const results = [];
  const { fps, transitionFrames, voice, chapters } = config;

  for (let i = 0; i < chapters.length; i++) {
    const ch = chapters[i];
    const mp3Path = path.join(AUDIO_DIR, `${ch.id}.mp3`);
    const cachePath = path.join(AUDIO_DIR, `${ch.id}.cache.json`);
    const keyObj = { narration: ch.narration, voice };
    const hash = sha(keyObj);

    let timestamps = null;
    if (fs.existsSync(mp3Path) && fs.existsSync(cachePath)) {
      const cached = JSON.parse(fs.readFileSync(cachePath, "utf8"));
      if (cached.hash === hash && cached.timestamps) {
        timestamps = cached.timestamps;
        console.log(`[cache] ${ch.id}`);
      }
    }

    if (!timestamps) {
      console.log(`[tts] ${ch.id} (${voice.voice} @ ${voice.speed}x)...`);
      const payload = {
        text: ch.narration,
        voice: voice.voice,
        stability: voice.stability,
        similarity_boost: voice.similarity_boost,
        speed: voice.speed,
        timestamps: true,
      };
      if (i > 0) payload.previous_text = chapters[i - 1].narration.slice(-160);
      if (i + 1 < chapters.length) payload.next_text = chapters[i + 1].narration.slice(0, 160);

      const data = await callFal(voice.model, payload);
      await downloadFile(data.audio.url, mp3Path);
      timestamps = data.timestamps;
      fs.writeFileSync(cachePath, JSON.stringify({ hash, timestamps }, null, 2));
    }

    const speechSec = probeDuration(mp3Path);
    const isLast = i === chapters.length - 1;
    const extraTransitionSec = isLast ? config.endCardTransitionFrames / fps : transitionFrames / fps;
    const totalSec = ch.leadInSec + speechSec + ch.tailSec + extraTransitionSec;
    const durationFrames = Math.ceil(totalSec * fps);
    const words = charTimestampsToWords(timestamps, ch.narration, ch.leadInSec, fps);

    results.push({
      id: ch.id,
      title: ch.title,
      narration: ch.narration,
      audio: `audio/${ch.id}.mp3`,
      leadInSec: ch.leadInSec,
      leadInFrames: Math.round(ch.leadInSec * fps),
      speechSec: Number(speechSec.toFixed(3)),
      durationFrames,
      durationSec: Number((durationFrames / fps).toFixed(3)),
      words,
    });
    console.log(`  -> speech=${speechSec.toFixed(2)}s, total=${(durationFrames / fps).toFixed(2)}s (${durationFrames}f), words=${words.length}`);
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
