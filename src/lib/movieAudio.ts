import type { MovieEvent, MovieTimeline } from "./movieTimeline";

export const DEFAULT_AUDIO_SAMPLE_RATE = 44_100;

export interface PadChordCue {
  timeSec: number;
  durationSec: number;
  freqs: number[];
  gain: number;
}

export interface PianoNoteCue {
  timeSec: number;
  freq: number;
  durationSec: number;
  gain: number;
  pan: number;
}

export interface TypingTapCue {
  timeSec: number;
  variant: number;
  gain: number;
  rate: number;
  pan: number;
}

export type MovieSfxKind =
  | "card_enter"
  | "directive"
  | "pivot_add"
  | "pivot_tight"
  | "swarm_pop"
  | "metric_up"
  | "metric_alert"
  | "shipped"
  | "time_jump";

export interface SfxCue {
  timeSec: number;
  kind: MovieSfxKind;
  gain: number;
  pan: number;
  stepIndex?: number;
}

export interface MovieAudioPlan {
  totalDurationSec: number;
  padChords: PadChordCue[];
  pianoNotes: PianoNoteCue[];
  typingTaps: TypingTapCue[];
  sfxCues: SfxCue[];
}

// Warm F major 9 / D minor 9 progression — calm, reflective, cinematic.
// All frequencies in Hz.
const PROGRESSION: Array<{
  pad: number[];
  melody: number[];
}> = [
  {
    // Fmaj9: F3, A3, C4, E4, G4
    pad: [174.61, 220.0, 261.63, 329.63],
    melody: [349.23, 392.0, 440.0, 523.25, 659.25, 587.33],
  },
  {
    // Cmaj9/E: E3, G3, C4, D4
    pad: [164.81, 196.0, 261.63, 293.66],
    melody: [329.63, 392.0, 440.0, 523.25, 587.33, 659.25],
  },
  {
    // Dm9: D3, A3, C4, E4
    pad: [146.83, 220.0, 261.63, 329.63],
    melody: [293.66, 349.23, 440.0, 523.25, 659.25, 440.0],
  },
  {
    // Bbmaj9: Bb2, F3, A3, C4, D4
    pad: [116.54, 174.61, 220.0, 293.66],
    melody: [349.23, 440.0, 523.25, 587.33, 440.0, 392.0],
  },
];

// Soft F-major pentatonic scale for swarm pops & chimes
const SWARM_NOTES = [349.23, 392.0, 440.0, 523.25, 587.33, 698.46]; // F4, G4, A4, C5, D5, F5

// Deterministic fast PRNG (Mulberry32) so soundtracks are repeatable and testable
const createRng = (seed: number): (() => number) => {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

const hashString = (input: string): number => {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const scheduleTypingBurst = (
  out: TypingTapCue[],
  startSec: number,
  endSec: number,
  charCount: number,
  rng: () => number,
  gainScale = 1,
) => {
  const span = endSec - startSec;
  if (span <= 0.08 || charCount <= 0) return;

  // Gentle, pleasant human typing rhythm (~8.5–11.5 taps/sec, capped cleanly)
  const targetTaps = Math.min(
    Math.max(3, Math.round(charCount * 0.24)),
    Math.floor(span * 11.2),
  );
  if (targetTaps <= 0) return;

  const baseStep = span / targetTaps;
  let t = startSec + Math.min(0.03, baseStep * 0.3);

  for (let i = 0; i < targetTaps; i++) {
    if (t >= endSec - 0.02) break;
    const progress = (t - startSec) / span;
    const jitter = (rng() - 0.5) * Math.min(0.022, baseStep * 0.28);
    const tapTime = Math.max(startSec, Math.min(endSec - 0.015, t + jitter));

    // Gentle phrase envelope so starts & ends taper softly
    const edgeFade =
      Math.min(1, progress / 0.14) * Math.min(1, (1 - progress) / 0.14);
    const velocity = (0.72 + rng() * 0.34) * (0.65 + 0.35 * edgeFade);

    out.push({
      timeSec: Number(tapTime.toFixed(4)),
      variant: Math.floor(rng() * 4),
      gain: Number((0.068 * velocity * gainScale).toFixed(4)),
      rate: Number((0.93 + rng() * 0.15).toFixed(4)),
      pan: Number((-0.18 + progress * 0.36 + (rng() - 0.5) * 0.08).toFixed(3)),
    });

    // Occasional micro-pause like a spacebar or word boundary
    const wordPause = i > 0 && i % 5 === 0 ? baseStep * 0.42 : 0;
    t += baseStep + wordPause;
  }
};

const planEventAudio = (
  event: MovieEvent,
  typingTaps: TypingTapCue[],
  sfxCues: SfxCue[],
  rng: () => number,
) => {
  const s = event.startSec;
  const d = event.durationSec;

  // Soft, barely-there page/air transition at card entrance
  sfxCues.push({
    timeSec: Number(s.toFixed(4)),
    kind: "card_enter",
    gain: 0.045,
    pan: 0,
  });

  if (event.storyKind === "time_jump") {
    sfxCues.push({
      timeSec: Number((s + 0.08).toFixed(4)),
      kind: "time_jump",
      gain: 0.075,
      pan: 0,
    });
    return;
  }

  // Headline writes during [0, 0.16] of beat duration
  const headEnd = s + d * 0.155;
  scheduleTypingBurst(
    typingTaps,
    s + 0.06,
    headEnd,
    event.headline.length,
    rng,
    0.88,
  );

  // Story-specific gentle harmonic accents + body/diff typing
  const hasDiff = (event.diffLines?.length ?? 0) > 0;
  const showsMetric = event.storyKind === "metric" && Boolean(event.metricCard);
  const showsSwarm =
    event.storyKind === "swarm" && Boolean(event.threads && event.threads.length > 0);

  if (event.storyKind === "directive") {
    sfxCues.push({
      timeSec: Number((s + 0.04).toFixed(4)),
      kind: "directive",
      gain: 0.085,
      pan: -0.08,
    });
  } else if (showsMetric) {
    // Synced with afterReveal (frac = 0.16)
    sfxCues.push({
      timeSec: Number((s + d * 0.16).toFixed(4)),
      kind: event.tone === "alert" ? "metric_alert" : "metric_up",
      gain: event.tone === "alert" ? 0.07 : 0.088,
      pan: 0.06,
    });
  } else if (showsSwarm && event.threads) {
    const count = Math.min(6, event.threads.length);
    for (let i = 0; i < count; i++) {
      // Matches movieRenderer.ts stagger = 0.18 + idx * 0.055
      const popTime = s + d * (0.18 + i * 0.055);
      sfxCues.push({
        timeSec: Number(popTime.toFixed(4)),
        kind: "swarm_pop",
        gain: 0.064,
        pan: Number((-0.24 + (count > 1 ? (i / (count - 1)) * 0.48 : 0.24)).toFixed(3)),
        stepIndex: i,
      });
    }
  } else if (event.storyKind === "pivot" || event.kind === "doc_edit") {
    const netAdd = (event.diffStats?.added ?? 1) >= (event.diffStats?.removed ?? 0);
    sfxCues.push({
      timeSec: Number((s + 0.06).toFixed(4)),
      kind: netAdd ? "pivot_add" : "pivot_tight",
      gain: 0.068,
      pan: 0.04,
    });
  } else if (event.storyKind === "shipped" || event.closesIssue) {
    sfxCues.push({
      timeSec: Number((s + 0.08).toFixed(4)),
      kind: "shipped",
      gain: 0.082,
      pan: 0.05,
    });
  }

  // Body writing phase — stops completely before the reading hold (~52%)
  if (showsMetric) {
    if (event.excerpt) {
      // Metric tldr writes in [0.22, 0.54]
      scheduleTypingBurst(
        typingTaps,
        s + d * 0.23,
        s + d * 0.52,
        event.excerpt.length,
        rng,
        0.78,
      );
    }
  } else if (showsSwarm) {
    if (event.excerpt) {
      // Swarm intro writes in [0.10, 0.32]
      scheduleTypingBurst(
        typingTaps,
        s + d * 0.11,
        s + d * 0.30,
        event.excerpt.length,
        rng,
        0.74,
      );
    }
  } else if (hasDiff) {
    const diffCharCount = (event.diffLines ?? []).reduce(
      (sum, line) => sum + (line.type === "same" ? 0 : line.text.length),
      0,
    );
    // Diff writes in [0.12, 0.50]
    scheduleTypingBurst(
      typingTaps,
      s + d * 0.13,
      s + d * 0.49,
      Math.max(24, diffCharCount),
      rng,
      0.85,
    );
  } else {
    const bodyChars = event.excerpt.length || 24;
    // Prose body writes in [0.12, 0.50]
    scheduleTypingBurst(
      typingTaps,
      s + d * 0.13,
      s + d * 0.49,
      bodyChars,
      rng,
      0.84,
    );
  }
};

/**
 * Pure, deterministic planner that scores a MovieTimeline into gentle ambient
 * pads, sparse felt-piano notes, cushioned typing taps, and harmonic story cues.
 */
export const buildMovieAudioPlan = (timeline: MovieTimeline): MovieAudioPlan => {
  const total = Math.max(1, timeline.totalDurationSec);
  const rng = createRng(
    hashString(`${timeline.projectSlug}:${timeline.events.length}:${Math.round(total * 10)}`),
  );

  const padChords: PadChordCue[] = [];
  const pianoNotes: PianoNoteCue[] = [];
  const typingTaps: TypingTapCue[] = [];
  const sfxCues: SfxCue[] = [];

  const outroStart = Math.max(0, total - timeline.outroDurationSec);

  // 1. Warm breathing ambient pad chords across the movie
  const barSec = 4.8;
  let barIdx = 0;
  let cursor = 0;
  while (cursor < outroStart - 0.6) {
    const chord = PROGRESSION[barIdx % PROGRESSION.length];
    const remainingToOutro = outroStart - cursor;
    const dur = Math.min(barSec, remainingToOutro + 0.9);
    padChords.push({
      timeSec: Number(cursor.toFixed(3)),
      durationSec: Number(Math.max(1.8, dur).toFixed(3)),
      freqs: chord.pad,
      gain: barIdx === 0 ? 0.036 : 0.042,
    });
    cursor += barSec;
    barIdx += 1;
  }

  // Outro resolves peacefully home to Fmaj9 and fades smoothly to silence
  padChords.push({
    timeSec: Number(Math.max(0, outroStart - 0.25).toFixed(3)),
    durationSec: Number(Math.max(1.8, total - Math.max(0, outroStart - 0.25) - 0.18).toFixed(3)),
    freqs: [174.61, 220.0, 261.63, 329.63, 392.0],
    gain: 0.044,
  });

  // 2. Signature tender 3-note intro motif (F4 -> A4 -> C5)
  const introMotif = [349.23, 440.0, 523.25];
  introMotif.forEach((freq, idx) => {
    const t = 0.24 + idx * 0.42;
    if (t < total - 0.6) {
      pianoNotes.push({
        timeSec: Number(t.toFixed(3)),
        freq,
        durationSec: 2.3,
        gain: 0.085 - idx * 0.008,
        pan: Number((-0.14 + idx * 0.14).toFixed(3)),
      });
    }
  });

  // 3. Sparse, reflective felt-piano accompaniment throughout the body
  let noteTime = Math.max(timeline.introDurationSec + 0.35, 2.2);
  let stepCount = 0;
  while (noteTime < outroStart - 0.7) {
    const chordBar = Math.floor(noteTime / barSec);
    const chord = PROGRESSION[chordBar % PROGRESSION.length];
    const melodyPool = chord.melody;
    const freq = melodyPool[stepCount % melodyPool.length];

    // Occasional gentle companion harmony a fifth/third below for warmth
    pianoNotes.push({
      timeSec: Number(noteTime.toFixed(3)),
      freq,
      durationSec: 2.4,
      gain: Number((0.056 + rng() * 0.018).toFixed(4)),
      pan: Number(((rng() - 0.5) * 0.34).toFixed(3)),
    });

    if (stepCount % 3 === 0) {
      const bassFreq = chord.pad[0];
      pianoNotes.push({
        timeSec: Number(noteTime.toFixed(3)),
        freq: bassFreq,
        durationSec: 3.1,
        gain: 0.048,
        pan: -0.06,
      });
    }

    // Leave generous breathing room between notes (1.25s – 2.15s)
    noteTime += 1.25 + rng() * 0.9;
    stepCount += 1;
  }

  // 4. Warm resolving outro piano arpeggio (F3 -> C4 -> A4 -> F5)
  const outroArp = [174.61, 261.63, 440.0, 523.25];
  outroArp.forEach((freq, idx) => {
    const t = outroStart + 0.12 + idx * 0.22;
    if (t < total - 0.45) {
      pianoNotes.push({
        timeSec: Number(t.toFixed(3)),
        freq,
        durationSec: Math.max(1.2, total - t - 0.15),
        gain: Number((0.072 - idx * 0.006).toFixed(4)),
        pan: Number((-0.16 + idx * 0.11).toFixed(3)),
      });
    }
  });

  // 5. Event-synced soft typing & harmonic story cues
  for (const event of timeline.events) {
    planEventAudio(event, typingTaps, sfxCues, rng);
  }

  return {
    totalDurationSec: total,
    padChords,
    pianoNotes,
    typingTaps,
    sfxCues,
  };
};

// === Procedural PCM Buffer Builders (Zero External Assets) ===

const createWarmReverbIR = (
  ctx: BaseAudioContext,
  durationSec = 1.85,
): AudioBuffer => {
  const rate = ctx.sampleRate;
  const length = Math.max(1, Math.floor(rate * durationSec));
  const buffer = ctx.createBuffer(2, length, rate);
  const rng = createRng(918273);

  for (let ch = 0; ch < 2; ch++) {
    const data = buffer.getChannelData(ch);
    let lp = 0;
    // Smooth 1-pole low-pass so the reverb tail is dark, silky, and warm
    const alpha = 0.16;
    for (let i = 0; i < length; i++) {
      const t = i / length;
      const white = rng() * 2 - 1;
      lp += alpha * (white - lp);
      // Gentle pre-delay swell (first 18ms) then smooth exponential decay
      const attack = Math.min(1, i / (rate * 0.018));
      const decay = Math.pow(1 - t, 2.75);
      data[i] = lp * attack * decay * 0.65;
    }
  }
  return buffer;
};

/**
 * Generates 4 subtly varied, plush, muted wooden-thock keycap tap buffers (~28ms).
 * Sounds soft and cozy — never sharp or clicky.
 */
const createSoftKeycapBuffers = (ctx: BaseAudioContext): AudioBuffer[] => {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * 0.032);
  const baseFreqs = [235, 268, 295, 252];
  const buffers: AudioBuffer[] = [];

  for (let v = 0; v < 4; v++) {
    const buf = ctx.createBuffer(1, length, rate);
    const data = buf.getChannelData(0);
    const rng = createRng(4019 + v * 131);
    const bodyFreq = baseFreqs[v];
    const tapFreq = 920 + v * 95;
    let lpNoise = 0;

    for (let i = 0; i < length; i++) {
      const t = i / rate;
      // Smooth 1.2ms attack avoids digital pop
      const att = Math.min(1, t / 0.0012);
      // Low-mid cushioned keycap thock
      const bodyEnv = Math.exp(-t * 165);
      const body = Math.sin(2 * Math.PI * bodyFreq * (1 - t * 8) * t) * bodyEnv;
      // Subtle muted wooden transient
      const woodEnv = Math.exp(-t * 420);
      const wood = Math.sin(2 * Math.PI * tapFreq * t) * woodEnv * 0.24;
      // Whisper of filtered felt air
      lpNoise += 0.22 * ((rng() * 2 - 1) - lpNoise);
      const air = lpNoise * Math.exp(-t * 280) * 0.22;

      data[i] = att * (body * 0.72 + wood + air);
    }
    buffers.push(buf);
  }
  return buffers;
};

/**
 * Generates a velvety soft air/paper brush (~120ms) for subtle card transitions.
 */
const createAirBrushBuffer = (ctx: BaseAudioContext): AudioBuffer => {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * 0.13);
  const buf = ctx.createBuffer(1, length, rate);
  const data = buf.getChannelData(0);
  const rng = createRng(77123);
  let lp1 = 0;
  let lp2 = 0;

  for (let i = 0; i < length; i++) {
    const progress = i / length;
    const white = rng() * 2 - 1;
    // Double-pole smooth lowpass -> silky warm air
    lp1 += 0.09 * (white - lp1);
    lp2 += 0.09 * (lp1 - lp2);
    const bell = Math.sin(Math.PI * progress);
    data[i] = lp2 * bell * bell * 2.2;
  }
  return buf;
};

// === Voice Schedulers inside BaseAudioContext ===

const scheduleFeltPianoNote = (
  ctx: BaseAudioContext,
  dryDest: AudioNode,
  wetDest: AudioNode,
  cue: PianoNoteCue,
) => {
  const start = Math.max(0, cue.timeSec);
  const dur = Math.max(0.25, cue.durationSec);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, start);
  env.gain.linearRampToValueAtTime(cue.gain, start + 0.016);
  env.gain.exponentialRampToValueAtTime(cue.gain * 0.34, start + Math.min(0.45, dur * 0.35));
  env.gain.exponentialRampToValueAtTime(0.0001, start + dur);

  const filter = ctx.createBiquadFilter();
  filter.type = "lowpass";
  filter.frequency.setValueAtTime(Math.min(1850, cue.freq * 3.4), start);
  filter.frequency.exponentialRampToValueAtTime(
    Math.max(420, cue.freq * 1.45),
    start + dur * 0.75,
  );
  filter.Q.value = 0.6;

  // Fundamental sine
  const osc1 = ctx.createOscillator();
  osc1.type = "sine";
  osc1.frequency.setValueAtTime(cue.freq, start);

  // Soft warm 2nd harmonic (felt-piano body)
  const osc2 = ctx.createOscillator();
  osc2.type = "triangle";
  osc2.frequency.setValueAtTime(cue.freq * 2, start);
  const g2 = ctx.createGain();
  g2.gain.value = 0.14;

  // Faint 3rd harmonic for clarity
  const osc3 = ctx.createOscillator();
  osc3.type = "sine";
  osc3.frequency.setValueAtTime(cue.freq * 3, start);
  const g3 = ctx.createGain();
  g3.gain.value = 0.035;

  osc1.connect(filter);
  osc2.connect(g2);
  g2.connect(filter);
  osc3.connect(g3);
  g3.connect(filter);
  filter.connect(env);

  let outNode: AudioNode = env;
  if (typeof ctx.createStereoPanner === "function") {
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-1, Math.min(1, cue.pan)), start);
    env.connect(panner);
    outNode = panner;
  }

  outNode.connect(dryDest);
  const send = ctx.createGain();
  send.gain.value = 0.38;
  outNode.connect(send);
  send.connect(wetDest);

  osc1.start(start);
  osc2.start(start);
  osc3.start(start);
  const stopAt = start + dur + 0.04;
  osc1.stop(stopAt);
  osc2.stop(stopAt);
  osc3.stop(stopAt);
};

const schedulePadChord = (
  ctx: BaseAudioContext,
  padBus: AudioNode,
  cue: PadChordCue,
) => {
  const start = Math.max(0, cue.timeSec);
  const dur = Math.max(0.8, cue.durationSec);
  const attack = Math.min(1.35, dur * 0.35);
  const release = Math.min(1.6, dur * 0.4);
  const sustainEnd = Math.max(start + attack + 0.05, start + dur - release);

  const chordGain = ctx.createGain();
  chordGain.gain.setValueAtTime(0.0001, start);
  chordGain.gain.linearRampToValueAtTime(cue.gain, start + attack);
  chordGain.gain.setValueAtTime(cue.gain, sustainEnd);
  chordGain.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  chordGain.connect(padBus);

  cue.freqs.forEach((freq, idx) => {
    const osc = ctx.createOscillator();
    osc.type = idx % 2 === 0 ? "sine" : "triangle";
    osc.frequency.setValueAtTime(freq, start);
    // Tiny warmth detune (±3 cents)
    osc.detune.setValueAtTime(idx % 2 === 0 ? -3 : 3, start);

    const voiceGain = ctx.createGain();
    voiceGain.gain.value = idx % 2 === 0 ? 0.65 : 0.35;
    osc.connect(voiceGain);
    voiceGain.connect(chordGain);

    osc.start(start);
    osc.stop(start + dur + 0.05);
  });
};

const scheduleHarmonicPing = (
  ctx: BaseAudioContext,
  dryDest: AudioNode,
  wetDest: AudioNode,
  opts: {
    timeSec: number;
    freq: number;
    durationSec: number;
    gain: number;
    pan: number;
    type?: OscillatorType;
    wetAmount?: number;
  },
) => {
  const start = Math.max(0, opts.timeSec);
  const dur = Math.max(0.12, opts.durationSec);

  const osc = ctx.createOscillator();
  osc.type = opts.type ?? "sine";
  osc.frequency.setValueAtTime(opts.freq, start);

  const env = ctx.createGain();
  env.gain.setValueAtTime(0.0001, start);
  env.gain.linearRampToValueAtTime(opts.gain, start + 0.014);
  env.gain.exponentialRampToValueAtTime(0.0001, start + dur);

  osc.connect(env);
  let out: AudioNode = env;
  if (typeof ctx.createStereoPanner === "function") {
    const panner = ctx.createStereoPanner();
    panner.pan.setValueAtTime(Math.max(-1, Math.min(1, opts.pan)), start);
    env.connect(panner);
    out = panner;
  }

  out.connect(dryDest);
  const wet = ctx.createGain();
  wet.gain.value = opts.wetAmount ?? 0.36;
  out.connect(wet);
  wet.connect(wetDest);

  osc.start(start);
  osc.stop(start + dur + 0.03);
};

const scheduleSfxCue = (
  ctx: BaseAudioContext,
  dryDest: AudioNode,
  wetDest: AudioNode,
  airBrushBuffer: AudioBuffer,
  cue: SfxCue,
) => {
  const t = Math.max(0, cue.timeSec);

  if (cue.kind === "card_enter") {
    const src = ctx.createBufferSource();
    src.buffer = airBrushBuffer;
    src.playbackRate.value = 0.95;
    const g = ctx.createGain();
    g.gain.value = cue.gain;
    src.connect(g);
    g.connect(dryDest);
    src.start(t);
    return;
  }

  if (cue.kind === "directive") {
    // Calm, grounded low felt-piano fifth (F3 + C4)
    scheduleFeltPianoNote(ctx, dryDest, wetDest, {
      timeSec: t,
      freq: 174.61,
      durationSec: 1.5,
      gain: cue.gain,
      pan: -0.1,
    });
    scheduleFeltPianoNote(ctx, dryDest, wetDest, {
      timeSec: t + 0.055,
      freq: 261.63,
      durationSec: 1.45,
      gain: cue.gain * 0.82,
      pan: 0.08,
    });
    return;
  }

  if (cue.kind === "pivot_add" || cue.kind === "pivot_tight") {
    const notes =
      cue.kind === "pivot_add" ? [261.63, 392.0] : [293.66, 261.63]; // C4->G4 or D4->C4
    notes.forEach((freq, idx) => {
      scheduleHarmonicPing(ctx, dryDest, wetDest, {
        timeSec: t + idx * 0.095,
        freq,
        durationSec: 0.72,
        gain: cue.gain * (idx === 0 ? 0.85 : 1),
        pan: idx === 0 ? -0.12 : 0.14,
        type: "triangle",
        wetAmount: 0.34,
      });
    });
    return;
  }

  if (cue.kind === "swarm_pop") {
    const note = SWARM_NOTES[(cue.stepIndex ?? 0) % SWARM_NOTES.length];
    // Soft muted kalimba/marimba-like pop
    scheduleHarmonicPing(ctx, dryDest, wetDest, {
      timeSec: t,
      freq: note,
      durationSec: 0.38,
      gain: cue.gain,
      pan: cue.pan,
      type: "sine",
      wetAmount: 0.28,
    });
    return;
  }

  if (cue.kind === "metric_up") {
    // Gentle ascending harp/celesta shimmer: F4 -> A4 -> C5 -> F5
    const shimmer = [349.23, 440.0, 523.25, 698.46];
    shimmer.forEach((freq, idx) => {
      scheduleHarmonicPing(ctx, dryDest, wetDest, {
        timeSec: t + idx * 0.072,
        freq,
        durationSec: 1.15 - idx * 0.1,
        gain: cue.gain * (0.72 + idx * 0.08),
        pan: -0.18 + idx * 0.12,
        type: "sine",
        wetAmount: 0.45,
      });
    });
    return;
  }

  if (cue.kind === "metric_alert") {
    // Thoughtful, gentle muted minor interval (D4 -> A3) — never harsh
    scheduleFeltPianoNote(ctx, dryDest, wetDest, {
      timeSec: t,
      freq: 293.66,
      durationSec: 1.2,
      gain: cue.gain,
      pan: -0.06,
    });
    scheduleFeltPianoNote(ctx, dryDest, wetDest, {
      timeSec: t + 0.11,
      freq: 220.0,
      durationSec: 1.35,
      gain: cue.gain * 0.9,
      pan: 0.06,
    });
    return;
  }

  if (cue.kind === "shipped") {
    // Warm resolved Fmaj7 bloom (F4 + A4 + C5 + E5)
    const chord = [349.23, 440.0, 523.25, 659.25];
    chord.forEach((freq, idx) => {
      scheduleHarmonicPing(ctx, dryDest, wetDest, {
        timeSec: t + idx * 0.055,
        freq,
        durationSec: 1.35,
        gain: cue.gain * (0.68 - idx * 0.06),
        pan: -0.15 + idx * 0.1,
        type: "sine",
        wetAmount: 0.44,
      });
    });
    return;
  }

  if (cue.kind === "time_jump") {
    // Soft breeze swell + delicate 3-note chime (C5 -> D5 -> F5)
    const src = ctx.createBufferSource();
    src.buffer = airBrushBuffer;
    src.playbackRate.value = 0.55;
    const g = ctx.createGain();
    g.gain.value = 0.055;
    src.connect(g);
    g.connect(wetDest);
    src.start(t);

    [523.25, 587.33, 698.46].forEach((freq, idx) => {
      scheduleHarmonicPing(ctx, dryDest, wetDest, {
        timeSec: t + 0.08 + idx * 0.13,
        freq,
        durationSec: 1.1,
        gain: cue.gain * 0.72,
        pan: -0.16 + idx * 0.16,
        type: "sine",
        wetAmount: 0.52,
      });
    });
  }
};

/**
 * Renders the complete movie soundtrack (gentle ambient bed + sparse felt piano
 * + soft typing foley + story-synced harmonic SFX) into a stereo AudioBuffer
 * using OfflineAudioContext. Fast (~80–150ms), deterministic, and reusable for
 * both live playback and MP4/WebM export.
 */
export const renderMovieSoundtrackBuffer = async (
  timeline: MovieTimeline,
  sampleRate = DEFAULT_AUDIO_SAMPLE_RATE,
): Promise<AudioBuffer> => {
  const OfflineCtx =
    typeof window !== "undefined"
      ? window.OfflineAudioContext ||
        (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
          .webkitOfflineAudioContext
      : undefined;
  if (!OfflineCtx) {
    throw new Error("OfflineAudioContext is not available in this browser.");
  }

  const plan = buildMovieAudioPlan(timeline);
  const totalSec = Math.max(0.5, plan.totalDurationSec);
  const frameCount = Math.ceil(totalSec * sampleRate);
  const ctx = new OfflineCtx(2, frameCount, sampleRate);

  // Master bus: warm 6.2kHz tone shaper -> soft compressor -> master envelope
  const masterGain = ctx.createGain();
  masterGain.gain.setValueAtTime(0.0001, 0);
  masterGain.gain.linearRampToValueAtTime(0.84, Math.min(0.22, totalSec * 0.1));
  const fadeOutStart = Math.max(0.25, totalSec - Math.min(1.05, totalSec * 0.22));
  masterGain.gain.setValueAtTime(0.84, fadeOutStart);
  masterGain.gain.linearRampToValueAtTime(0.0001, Math.max(fadeOutStart + 0.05, totalSec - 0.03));

  const compressor = ctx.createDynamicsCompressor();
  compressor.threshold.value = -14;
  compressor.knee.value = 18;
  compressor.ratio.value = 3;
  compressor.attack.value = 0.012;
  compressor.release.value = 0.22;

  const masterTone = ctx.createBiquadFilter();
  masterTone.type = "lowpass";
  masterTone.frequency.value = 6200;
  masterTone.Q.value = 0.5;

  masterTone.connect(compressor);
  compressor.connect(masterGain);
  masterGain.connect(ctx.destination);

  // Shared lush dark room reverb
  const reverbSend = ctx.createGain();
  const convolver = ctx.createConvolver();
  convolver.buffer = createWarmReverbIR(ctx, 1.85);
  const reverbWet = ctx.createGain();
  reverbWet.gain.value = 0.28;
  reverbSend.connect(convolver);
  convolver.connect(reverbWet);
  reverbWet.connect(masterTone);

  // Warm pad lowpass bus
  const padFilter = ctx.createBiquadFilter();
  padFilter.type = "lowpass";
  padFilter.frequency.value = 560;
  padFilter.Q.value = 0.65;
  padFilter.connect(masterTone);
  const padToReverb = ctx.createGain();
  padToReverb.gain.value = 0.45;
  padFilter.connect(padToReverb);
  padToReverb.connect(reverbSend);

  // Pre-build tiny procedural foley buffers
  const keycapBuffers = createSoftKeycapBuffers(ctx);
  const airBrushBuffer = createAirBrushBuffer(ctx);

  // Schedule pads
  for (const chord of plan.padChords) {
    if (chord.timeSec < totalSec) {
      schedulePadChord(ctx, padFilter, chord);
    }
  }

  // Schedule felt piano
  for (const note of plan.pianoNotes) {
    if (note.timeSec < totalSec) {
      scheduleFeltPianoNote(ctx, masterTone, reverbSend, note);
    }
  }

  // Schedule soft typing taps
  for (const tap of plan.typingTaps) {
    if (tap.timeSec >= totalSec - 0.05) continue;
    const src = ctx.createBufferSource();
    src.buffer = keycapBuffers[tap.variant % keycapBuffers.length];
    src.playbackRate.setValueAtTime(tap.rate, tap.timeSec);

    const g = ctx.createGain();
    g.gain.setValueAtTime(tap.gain, tap.timeSec);
    src.connect(g);

    let out: AudioNode = g;
    if (typeof ctx.createStereoPanner === "function") {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(tap.pan, tap.timeSec);
      g.connect(panner);
      out = panner;
    }

    out.connect(masterTone);
    const revTap = ctx.createGain();
    revTap.gain.value = 0.08;
    out.connect(revTap);
    revTap.connect(reverbSend);

    src.start(tap.timeSec);
  }

  // Schedule gentle harmonic story SFX
  for (const cue of plan.sfxCues) {
    if (cue.timeSec < totalSec - 0.05) {
      scheduleSfxCue(ctx, masterTone, reverbSend, airBrushBuffer, cue);
    }
  }

  return ctx.startRendering();
};
