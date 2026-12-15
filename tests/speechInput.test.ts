import { describe, expect, it, vi } from "vitest";
import {
  advanceDictationAnchor,
  claimActiveSpeechSession,
  composeDictatedValue,
  createSpeechDictationSession,
  extractRecognitionTranscript,
  formatSpeechError,
  getSpeechRecognitionConstructor,
  isRecoverableSpeechError,
  isSpeechRecognitionSupported,
  joinTranscriptChunks,
  releaseActiveSpeechSession,
  shouldUseContinuousRecognition,
  type SpeechRecognitionConstructor,
  type SpeechRecognitionLike,
  type SpeechRecognitionResultListLike,
} from "../src/lib/speechInput";

const makeResults = (
  items: Array<{ isFinal: boolean; transcript: string }>,
): SpeechRecognitionResultListLike => {
  const list: Record<number, { isFinal: boolean; length: number; 0: { transcript: string } }> = {};
  items.forEach((item, idx) => {
    list[idx] = {
      isFinal: item.isFinal,
      length: 1,
      0: { transcript: item.transcript },
    };
  });
  return Object.assign(list, { length: items.length });
};

describe("speech recognition feature detection", () => {
  it("returns standard SpeechRecognition over webkitSpeechRecognition", () => {
    const Standard = vi.fn() as unknown as SpeechRecognitionConstructor;
    const Webkit = vi.fn() as unknown as SpeechRecognitionConstructor;

    expect(
      getSpeechRecognitionConstructor({
        SpeechRecognition: Standard,
        webkitSpeechRecognition: Webkit,
      }),
    ).toBe(Standard);
    expect(
      getSpeechRecognitionConstructor({
        webkitSpeechRecognition: Webkit,
      }),
    ).toBe(Webkit);
    expect(isSpeechRecognitionSupported({ webkitSpeechRecognition: Webkit })).toBe(true);
  });

  it("returns null / false when unsupported", () => {
    expect(getSpeechRecognitionConstructor({})).toBeNull();
    expect(getSpeechRecognitionConstructor(undefined)).toBeNull();
    expect(isSpeechRecognitionSupported({})).toBe(false);
  });

  it("disables continuous mode on Android and enables it on desktop / iOS", () => {
    expect(
      shouldUseContinuousRecognition(
        "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36",
      ),
    ).toBe(false);
    expect(
      shouldUseContinuousRecognition(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 Version/17.5 Safari/605.1.15",
      ),
    ).toBe(true);
    expect(
      shouldUseContinuousRecognition(
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
      ),
    ).toBe(true);
  });
});

describe("extractRecognitionTranscript", () => {
  it("combines committed final and live interim chunks cleanly", () => {
    const results = makeResults([
      { isFinal: true, transcript: "Ship the landing page" },
      { isFinal: true, transcript: " tomorrow morning" },
      { isFinal: false, transcript: " please" },
    ]);

    expect(extractRecognitionTranscript(results)).toEqual({
      committed: "Ship the landing page tomorrow morning",
      interim: "please",
      spoken: "Ship the landing page tomorrow morning please",
    });
  });

  it("skips blank chunks and attaches standalone punctuation cleanly", () => {
    expect(joinTranscriptChunks(["", "  Hello  ", "world", "!"])).toBe(
      "Hello world!",
    );
  });
});

describe("composeDictatedValue", () => {
  it("fills an empty field and places caret at end", () => {
    expect(
      composeDictatedValue({
        before: "",
        after: "",
        spoken: "Check conversion rates",
      }),
    ).toEqual({
      value: "Check conversion rates",
      caret: 22,
    });
  });

  it("inserts spacing automatically when appending or splicing mid-sentence", () => {
    expect(
      composeDictatedValue({
        before: "Hello",
        after: "",
        spoken: "Claire",
      }),
    ).toEqual({
      value: "Hello Claire",
      caret: 12,
    });

    expect(
      composeDictatedValue({
        before: "Keep",
        after: "simple",
        spoken: "it super",
      }),
    ).toEqual({
      value: "Keep it super simple",
      caret: 13,
    });
  });

  it("respects existing whitespace, newlines, brackets, and trailing punctuation", () => {
    expect(
      composeDictatedValue({
        before: "# Goals\n- ",
        after: "\n# Constraints",
        spoken: "Reach 100 active users",
      }),
    ).toEqual({
      value: "# Goals\n- Reach 100 active users\n# Constraints",
      caret: 32,
    });

    expect(
      composeDictatedValue({
        before: "Note (",
        after: ").",
        spoken: "verified",
      }),
    ).toEqual({
      value: "Note (verified).",
      caret: 14,
    });
  });

  it("returns original text unchanged when spoken is blank", () => {
    expect(
      composeDictatedValue({
        before: "Hello ",
        after: "world",
        spoken: "   ",
      }),
    ).toEqual({
      value: "Hello world",
      caret: 6,
    });
  });
});

describe("formatSpeechError", () => {
  it("suppresses benign stop codes and maps actionable errors", () => {
    expect(formatSpeechError("no-speech")).toBeNull();
    expect(formatSpeechError("aborted")).toBeNull();
    expect(formatSpeechError("not-allowed")).toBe("Microphone permission denied");
    expect(formatSpeechError("service-not-allowed")).toBe(
      "Microphone permission denied",
    );
    expect(formatSpeechError("audio-capture")).toBe("No microphone found");
    expect(formatSpeechError("network")).toBe("Speech recognition network error");
    expect(formatSpeechError("something-else")).toBe("Voice input failed");
  });
});

describe("active speech session coordination", () => {
  it("stops the previous active session when another field claims the mic", () => {
    const stopA = vi.fn();
    const stopB = vi.fn();

    claimActiveSpeechSession(stopA);
    expect(stopA).not.toHaveBeenCalled();

    claimActiveSpeechSession(stopB);
    expect(stopA).toHaveBeenCalledTimes(1);
    expect(stopB).not.toHaveBeenCalled();

    releaseActiveSpeechSession(stopB);
    const stopC = vi.fn();
    claimActiveSpeechSession(stopC);
    expect(stopB).not.toHaveBeenCalled();
    releaseActiveSpeechSession(stopC);
  });
});

interface FakeRecognition extends SpeechRecognitionLike {
  startCalls: number;
  stopCalls: number;
  abortCalls: number;
  throwOnStart?: boolean;
}

const makeFakeRecognition = (throwOnStart = false): FakeRecognition => {
  const rec: FakeRecognition = {
    continuous: false,
    interimResults: false,
    lang: "",
    onresult: null,
    onerror: null,
    onend: null,
    startCalls: 0,
    stopCalls: 0,
    abortCalls: 0,
    throwOnStart,
    start() {
      rec.startCalls += 1;
      if (rec.throwOnStart) {
        throw new Error("InvalidStateError");
      }
    },
    stop() {
      rec.stopCalls += 1;
    },
    abort() {
      rec.abortCalls += 1;
    },
  };
  return rec;
};

describe("speech dictation session auto-restart (macOS ~2s timeout resilience)", () => {
  it("treats no-speech as recoverable and advances dictation anchor cleanly", () => {
    expect(isRecoverableSpeechError("no-speech")).toBe(true);
    expect(isRecoverableSpeechError("not-allowed")).toBe(false);
    expect(isRecoverableSpeechError("aborted")).toBe(false);

    expect(
      advanceDictationAnchor({ before: "Keep", after: "simple" }, "it"),
    ).toEqual({
      before: "Keep it",
      after: "simple",
    });
    expect(
      advanceDictationAnchor({ before: "Keep", after: "simple" }, "   "),
    ).toEqual({
      before: "Keep",
      after: "simple",
    });
  });

  it("survives macOS ~2s no-speech + onend timeouts without stopping and keeps listening", () => {
    let clock = 1000;
    const rec = makeFakeRecognition();
    const updates: Array<{ value: string; caret: number }> = [];
    const onError = vi.fn();
    const onEnd = vi.fn();

    const session = createSpeechDictationSession({
      createRecognition: () => rec,
      continuous: true,
      initialAnchor: { before: "# Demo\n\n", after: "" },
      onUpdate: (u) => updates.push(u),
      onError,
      onEnd,
      now: () => clock,
    });

    expect(session.start()).toBe(true);
    expect(session.isActive()).toBe(true);
    expect(rec.startCalls).toBe(1);

    // 2 seconds of silence on macOS triggers no-speech followed by onend
    clock += 2000;
    rec.onerror?.({ error: "no-speech" });
    rec.onend?.();

    expect(session.isActive()).toBe(true);
    expect(onError).not.toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();
    expect(rec.startCalls).toBe(2);

    // User speaks after the pause
    clock += 500;
    rec.onresult?.({
      results: makeResults([{ isFinal: true, transcript: "Build the landing page." }]),
    });

    expect(updates[updates.length - 1]).toEqual({
      value: "# Demo\n\nBuild the landing page.",
      caret: 31,
    });
  });

  it("preserves prior dictated text and splices cleanly across multiple premature onend restarts", () => {
    let clock = 5000;
    const rec = makeFakeRecognition();
    const updates: Array<{ value: string; caret: number }> = [];
    const onEnd = vi.fn();

    const session = createSpeechDictationSession({
      createRecognition: () => rec,
      continuous: true,
      initialAnchor: { before: "Keep", after: "simple" },
      onUpdate: (u) => updates.push(u),
      onError: vi.fn(),
      onEnd,
      now: () => clock,
    });

    session.start();

    clock += 800;
    rec.onresult?.({
      results: makeResults([{ isFinal: true, transcript: "it" }]),
    });
    expect(updates[updates.length - 1]).toEqual({
      value: "Keep it simple",
      caret: 7,
    });

    // Browser fires onend after ~2s pause
    clock += 2000;
    rec.onend?.();
    expect(session.isActive()).toBe(true);
    expect(rec.startCalls).toBe(2);

    // Next utterance arrives in a fresh results list
    clock += 600;
    rec.onresult?.({
      results: makeResults([{ isFinal: true, transcript: "super" }]),
    });
    expect(updates[updates.length - 1]).toEqual({
      value: "Keep it super simple",
      caret: 13,
    });

    // Explicit user stop ends cleanly without restarting
    session.stop(false);
    expect(session.isActive()).toBe(false);
    expect(rec.stopCalls).toBe(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(rec.startCalls).toBe(2);
  });

  it("falls back to a fresh recognition instance when synchronous restart throws", () => {
    let clock = 1000;
    const rec1 = makeFakeRecognition(false);
    const rec2 = makeFakeRecognition(false);
    const instances = [rec1, rec2];
    let scheduledFn: (() => void) | null = null;
    const onEnd = vi.fn();

    const session = createSpeechDictationSession({
      createRecognition: () => instances.shift()!,
      continuous: true,
      initialAnchor: { before: "", after: "" },
      onUpdate: vi.fn(),
      onError: vi.fn(),
      onEnd,
      now: () => clock,
      scheduleTimer: (fn) => {
        scheduledFn = fn;
        return 42;
      },
      clearTimer: vi.fn(),
    });

    session.start();
    // Simulate Safari throwing InvalidStateError on synchronous restart inside onend
    rec1.throwOnStart = true;
    clock += 2000;
    rec1.onend?.();

    expect(session.isActive()).toBe(true);
    expect(onEnd).not.toHaveBeenCalled();
    expect(scheduledFn).not.toBeNull();

    scheduledFn!();
    expect(rec2.startCalls).toBe(1);
    expect(session.isActive()).toBe(true);
  });

  it("stops cleanly on fatal errors or repeated rapid empty ends", () => {
    let clock = 1000;
    const recFatal = makeFakeRecognition();
    const onError = vi.fn();
    const onEnd = vi.fn();

    const fatalSession = createSpeechDictationSession({
      createRecognition: () => recFatal,
      continuous: true,
      initialAnchor: { before: "", after: "" },
      onUpdate: vi.fn(),
      onError,
      onEnd,
      now: () => clock,
    });

    fatalSession.start();
    recFatal.onerror?.({ error: "not-allowed" });
    expect(fatalSession.isActive()).toBe(false);
    expect(onError).toHaveBeenCalledWith("Microphone permission denied");
    expect(onEnd).toHaveBeenCalledTimes(1);

    // Rapid empty ends (e.g. broken audio device) stop instead of looping forever
    const created: FakeRecognition[] = [];
    const timers: Array<() => void> = [];
    const onLoopEnd = vi.fn();

    const loopSession = createSpeechDictationSession({
      createRecognition: () => {
        const r = makeFakeRecognition();
        created.push(r);
        return r;
      },
      continuous: true,
      initialAnchor: { before: "", after: "" },
      onUpdate: vi.fn(),
      onError: vi.fn(),
      onEnd: onLoopEnd,
      now: () => clock,
      scheduleTimer: (fn) => {
        timers.push(fn);
        return timers.length;
      },
      clearTimer: vi.fn(),
      maxRapidEmptyRestarts: 2,
    });

    loopSession.start();
    for (let i = 0; i < 3; i += 1) {
      clock += 50; // < rapidEndThresholdMs
      created[created.length - 1].onend?.();
      const next = timers.shift();
      if (next) next();
    }

    expect(loopSession.isActive()).toBe(false);
    expect(onLoopEnd).toHaveBeenCalledTimes(1);
  });

  it("does not auto-restart in non-continuous mode (Android Chrome)", () => {
    let clock = 1000;
    const rec = makeFakeRecognition();
    const onEnd = vi.fn();

    const session = createSpeechDictationSession({
      createRecognition: () => rec,
      continuous: false,
      initialAnchor: { before: "", after: "" },
      onUpdate: vi.fn(),
      onError: vi.fn(),
      onEnd,
      now: () => clock,
    });

    session.start();
    clock += 2000;
    rec.onend?.();

    expect(session.isActive()).toBe(false);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(rec.startCalls).toBe(1);
  });
});
