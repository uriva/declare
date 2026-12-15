export interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence?: number;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike | undefined;
}

export interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike | undefined;
}

export interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: SpeechRecognitionResultListLike;
}

export interface SpeechRecognitionErrorEventLike {
  error: string;
  message?: string;
}

export interface SpeechRecognitionLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

export type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

interface SpeechWindowLike {
  SpeechRecognition?: SpeechRecognitionConstructor;
  webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

export const getSpeechRecognitionConstructor = (
  win: SpeechWindowLike | undefined = typeof window !== "undefined"
    ? (window as unknown as SpeechWindowLike)
    : undefined,
): SpeechRecognitionConstructor | null => {
  if (!win) return null;
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
};

export const isSpeechRecognitionSupported = (
  win?: SpeechWindowLike,
): boolean => getSpeechRecognitionConstructor(win) !== null;

/**
 * Android Chrome's continuous SpeechRecognition duplicates cumulative final
 * results across utterances; single-utterance mode avoids repeated phrases.
 */
export const shouldUseContinuousRecognition = (
  userAgent: string = typeof navigator !== "undefined"
    ? navigator.userAgent
    : "",
): boolean => !/android/i.test(userAgent);

const ATTACH_TO_PREVIOUS_RE = /^[,.;:!?)\]}]/;
const ATTACH_TO_NEXT_RE = /[(\[{"']$/;

export const joinTranscriptChunks = (chunks: string[]): string => {
  let out = "";
  for (const raw of chunks) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (!out) {
      out = trimmed;
    } else if (ATTACH_TO_PREVIOUS_RE.test(trimmed)) {
      out += trimmed;
    } else {
      out += ` ${trimmed}`;
    }
  }
  return out;
};

export const extractRecognitionTranscript = (
  results: SpeechRecognitionResultListLike,
): { committed: string; interim: string; spoken: string } => {
  const finalChunks: string[] = [];
  const interimChunks: string[] = [];

  for (let i = 0; i < results.length; i += 1) {
    const result = results[i];
    const transcript = result?.[0]?.transcript;
    if (!result || !transcript) continue;
    if (result.isFinal) {
      finalChunks.push(transcript);
    } else {
      interimChunks.push(transcript);
    }
  }

  const committed = joinTranscriptChunks(finalChunks);
  const interim = joinTranscriptChunks(interimChunks);
  const spoken = joinTranscriptChunks([committed, interim]);
  return { committed, interim, spoken };
};

export const composeDictatedValue = ({
  before,
  after,
  spoken,
}: {
  before: string;
  after: string;
  spoken: string;
}): { value: string; caret: number } => {
  const cleanSpoken = spoken.trim();
  if (!cleanSpoken) {
    return { value: before + after, caret: before.length };
  }

  const needsLeadingSpace =
    before.length > 0 &&
    !/\s$/.test(before) &&
    !ATTACH_TO_NEXT_RE.test(before) &&
    !ATTACH_TO_PREVIOUS_RE.test(cleanSpoken);

  const needsTrailingSpace =
    after.length > 0 &&
    !/^\s/.test(after) &&
    !ATTACH_TO_PREVIOUS_RE.test(after);

  const prefix = needsLeadingSpace ? `${before} ` : before;
  const suffix = needsTrailingSpace ? ` ${after}` : after;
  const value = `${prefix}${cleanSpoken}${suffix}`;
  return {
    value,
    caret: prefix.length + cleanSpoken.length,
  };
};

export const isRecoverableSpeechError = (errorCode: string): boolean =>
  errorCode === "no-speech";

export const formatSpeechError = (errorCode: string): string | null => {
  switch (errorCode) {
    case "no-speech":
    case "aborted":
      return null;
    case "not-allowed":
    case "service-not-allowed":
      return "Microphone permission denied";
    case "audio-capture":
      return "No microphone found";
    case "network":
      return "Speech recognition network error";
    default:
      return "Voice input failed";
  }
};

export interface DictationAnchor {
  before: string;
  after: string;
}

export const advanceDictationAnchor = (
  anchor: DictationAnchor,
  spoken: string,
): DictationAnchor => {
  if (!spoken.trim()) return anchor;
  const { value, caret } = composeDictatedValue({
    before: anchor.before,
    after: anchor.after,
    spoken,
  });
  return {
    before: value.slice(0, caret),
    after: anchor.after,
  };
};

export interface SpeechDictationSessionOptions {
  createRecognition: () => SpeechRecognitionLike;
  continuous: boolean;
  initialAnchor: DictationAnchor;
  onUpdate: (update: { value: string; caret: number }) => void;
  onError: (message: string) => void;
  onEnd: () => void;
  now?: () => number;
  scheduleTimer?: (fn: () => void, ms: number) => number;
  clearTimer?: (id: number) => void;
  restartDelayMs?: number;
  rapidEndThresholdMs?: number;
  maxRapidEmptyRestarts?: number;
}

export interface SpeechDictationSession {
  start: () => boolean;
  stop: (abort?: boolean) => void;
  isActive: () => boolean;
}

const detachRecognition = (rec: SpeechRecognitionLike): void => {
  rec.onresult = null;
  rec.onerror = null;
  rec.onend = null;
};

/**
 * Manages a Web Speech dictation session that survives macOS Safari/Chrome
 * silence timeouts (~2s `no-speech` / premature `onend`) by advancing the text
 * anchor and restarting seamlessly until the user explicitly stops.
 */
export const createSpeechDictationSession = ({
  createRecognition,
  continuous,
  initialAnchor,
  onUpdate,
  onError,
  onEnd,
  now = () => Date.now(),
  scheduleTimer = (fn, ms) => window.setTimeout(fn, ms),
  clearTimer = (id) => window.clearTimeout(id),
  restartDelayMs = 150,
  rapidEndThresholdMs = 350,
  maxRapidEmptyRestarts = 2,
}: SpeechDictationSessionOptions): SpeechDictationSession => {
  let active = false;
  let recognition: SpeechRecognitionLike | null = null;
  let anchor: DictationAnchor = { ...initialAnchor };
  let segmentSpoken = "";
  let segmentStartedAt = 0;
  let hadSegmentResult = false;
  let rapidEmptyEnds = 0;
  let restartTimer: number | null = null;

  const clearRestartTimer = () => {
    if (restartTimer !== null) {
      clearTimer(restartTimer);
      restartTimer = null;
    }
  };

  const finish = (errorMessage: string | null) => {
    if (!active) return;
    active = false;
    clearRestartTimer();
    const rec = recognition;
    recognition = null;
    if (rec) detachRecognition(rec);
    if (errorMessage) onError(errorMessage);
    onEnd();
  };

  const scheduleFreshRestart = () => {
    clearRestartTimer();
    restartTimer = scheduleTimer(() => {
      restartTimer = null;
      if (!active) return;
      const fresh = createRecognition();
      recognition = fresh;
      if (!bindAndStart(fresh, false)) {
        finish(null);
      }
    }, restartDelayMs);
  };

  const bindAndStart = (
    rec: SpeechRecognitionLike,
    isInitialStart: boolean,
  ): boolean => {
    rec.continuous = continuous;
    rec.interimResults = true;
    segmentSpoken = "";
    hadSegmentResult = false;
    segmentStartedAt = now();

    rec.onresult = (event) => {
      if (!active || recognition !== rec) return;
      const { spoken } = extractRecognitionTranscript(event.results);
      if (!spoken) return;
      hadSegmentResult = true;
      rapidEmptyEnds = 0;
      segmentSpoken = spoken;
      onUpdate(
        composeDictatedValue({
          before: anchor.before,
          after: anchor.after,
          spoken,
        }),
      );
    };

    rec.onerror = (event) => {
      if (!active || recognition !== rec) return;
      if (continuous && isRecoverableSpeechError(event.error)) {
        return;
      }
      const msg = formatSpeechError(event.error);
      detachRecognition(rec);
      recognition = null;
      try {
        rec.abort();
      } catch {
        // Ignore already-stopped recognition instances
      }
      finish(msg);
    };

    rec.onend = () => {
      if (!active || recognition !== rec) return;
      if (!continuous) {
        finish(null);
        return;
      }

      if (segmentSpoken) {
        anchor = advanceDictationAnchor(anchor, segmentSpoken);
        segmentSpoken = "";
      }

      const elapsed = now() - segmentStartedAt;
      const wasRapidEmptyEnd = !hadSegmentResult && elapsed < rapidEndThresholdMs;
      if (wasRapidEmptyEnd) {
        rapidEmptyEnds += 1;
        if (rapidEmptyEnds > maxRapidEmptyRestarts) {
          finish(null);
          return;
        }
        detachRecognition(rec);
        recognition = null;
        scheduleFreshRestart();
        return;
      }

      if (hadSegmentResult) {
        rapidEmptyEnds = 0;
      }

      segmentSpoken = "";
      hadSegmentResult = false;
      segmentStartedAt = now();
      try {
        rec.start();
      } catch {
        detachRecognition(rec);
        recognition = null;
        scheduleFreshRestart();
      }
    };

    try {
      rec.start();
      return true;
    } catch {
      detachRecognition(rec);
      if (recognition === rec) {
        recognition = null;
      }
      if (isInitialStart) {
        finish("Voice input failed to start");
      }
      return false;
    }
  };

  return {
    start: () => {
      if (active) return true;
      active = true;
      const rec = createRecognition();
      recognition = rec;
      return bindAndStart(rec, true);
    },
    stop: (abort = false) => {
      if (!active) return;
      active = false;
      clearRestartTimer();
      const rec = recognition;
      recognition = null;
      if (rec) {
        detachRecognition(rec);
        try {
          if (abort) {
            rec.abort();
          } else {
            rec.stop();
          }
        } catch {
          // Ignore already-stopped recognition instances
        }
      }
      onEnd();
    },
    isActive: () => active,
  };
};

let activeSessionStop: (() => void) | null = null;

export const claimActiveSpeechSession = (stop: () => void): void => {
  if (activeSessionStop && activeSessionStop !== stop) {
    const previous = activeSessionStop;
    activeSessionStop = null;
    previous();
  }
  activeSessionStop = stop;
};

export const releaseActiveSpeechSession = (stop: () => void): void => {
  if (activeSessionStop === stop) {
    activeSessionStop = null;
  }
};
