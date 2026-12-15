import { useCallback, useEffect, useRef, useState } from "react";
import type { MovieTimeline } from "./movieTimeline";
import { renderMovieSoundtrackBuffer } from "./movieAudio";

const MUTE_STORAGE_KEY = "declare-movie-muted";

const readInitialMuted = (): boolean => {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
};

export interface UseMovieSoundOptions {
  timeline: MovieTimeline | null;
  playing: boolean;
  exporting: boolean;
  getTimeSec: () => number;
}

export interface MovieSoundState {
  muted: boolean;
  needsUnlock: boolean;
  toggleMute: () => void;
  unlockAudio: () => void;
  resyncToTime: (sec: number) => void;
  getRenderedBuffer: () => AudioBuffer | null;
}

/**
 * Shared client-side Web Audio playback controller for ProjectMovieModal and
 * PublicMoviePage. Pre-renders the timeline's procedural soundtrack offline
 * (~100ms), keeps audio sample-accurate on play/pause/seek, persists mute state,
 * and gracefully handles browser autoplay policies without breaking playback.
 */
export const useMovieSound = ({
  timeline,
  playing,
  exporting,
  getTimeSec,
}: UseMovieSoundOptions): MovieSoundState => {
  const [muted, setMuted] = useState<boolean>(readInitialMuted);
  const [bufferVersion, setBufferVersion] = useState(0);
  const [needsUnlock, setNeedsUnlock] = useState(false);

  const audioCtxRef = useRef<AudioContext | null>(null);
  const masterGainRef = useRef<GainNode | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const bufferRef = useRef<AudioBuffer | null>(null);
  const renderSeqRef = useRef(0);

  const playingRef = useRef(playing);
  const exportingRef = useRef(exporting);
  const mutedRef = useRef(muted);
  const getTimeSecRef = useRef(getTimeSec);

  playingRef.current = playing;
  exportingRef.current = exporting;
  mutedRef.current = muted;
  getTimeSecRef.current = getTimeSec;

  const stopSource = useCallback((immediate = false) => {
    const src = sourceRef.current;
    sourceRef.current = null;
    if (!src) return;

    const ctx = audioCtxRef.current;
    const gain = masterGainRef.current;
    try {
      if (!immediate && ctx && gain && ctx.state === "running") {
        const now = ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(Math.max(0.0001, gain.gain.value), now);
        gain.gain.linearRampToValueAtTime(0.0001, now + 0.04);
        src.stop(now + 0.045);
      } else {
        src.stop();
      }
    } catch {
      // Source may have already finished naturally
    }
  }, []);

  const ensureAudioContext = useCallback((): AudioContext | null => {
    if (typeof window === "undefined") return null;
    if (audioCtxRef.current && audioCtxRef.current.state !== "closed") {
      return audioCtxRef.current;
    }
    const Ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) return null;

    const ctx = new Ctor();
    const gain = ctx.createGain();
    gain.gain.value = 0.0001;
    gain.connect(ctx.destination);
    audioCtxRef.current = ctx;
    masterGainRef.current = gain;
    return ctx;
  }, []);

  const startFrom = useCallback(
    (offsetSec: number) => {
      stopSource(true);
      const buffer = bufferRef.current;
      if (!buffer || !playingRef.current || exportingRef.current || mutedRef.current) {
        return;
      }

      const clampedOffset = Math.max(0, Math.min(offsetSec, Math.max(0, buffer.duration - 0.05)));
      if (clampedOffset >= buffer.duration - 0.05) return;

      const ctx = ensureAudioContext();
      const gain = masterGainRef.current;
      if (!ctx || !gain) return;

      const launch = () => {
        if (!playingRef.current || exportingRef.current || mutedRef.current) return;
        if (bufferRef.current !== buffer) return;
        if (ctx.state !== "running") {
          setNeedsUnlock(true);
          return;
        }
        setNeedsUnlock(false);
        stopSource(true);

        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(gain);

        const now = ctx.currentTime;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.linearRampToValueAtTime(1.0, now + 0.06);

        const liveOffset = Math.max(
          0,
          Math.min(getTimeSecRef.current(), Math.max(0, buffer.duration - 0.05)),
        );
        src.onended = () => {
          if (sourceRef.current === src) {
            sourceRef.current = null;
          }
        };
        sourceRef.current = src;
        src.start(0, liveOffset);
      };

      if (ctx.state === "running") {
        launch();
      } else {
        void ctx
          .resume()
          .then(() => {
            if (ctx.state === "running") {
              launch();
            } else {
              setNeedsUnlock(true);
            }
          })
          .catch(() => {
            setNeedsUnlock(true);
          });
      }
    },
    [ensureAudioContext, stopSource],
  );

  // Pre-render the soundtrack offline whenever the timeline changes (new cut or speed)
  useEffect(() => {
    stopSource(true);
    bufferRef.current = null;
    if (!timeline || timeline.events.length === 0) return;

    const seq = ++renderSeqRef.current;
    void renderMovieSoundtrackBuffer(timeline)
      .then((buf) => {
        if (renderSeqRef.current !== seq) return;
        bufferRef.current = buf;
        setBufferVersion((v) => v + 1);
      })
      .catch(() => {
        // Silently degrade to silent playback if Web Audio is unavailable
      });
  }, [timeline, stopSource]);

  // Sync live audio whenever playing/muted/exporting/buffer changes
  useEffect(() => {
    if (!playing || exporting || muted || !bufferRef.current) {
      stopSource(false);
      if (muted) setNeedsUnlock(false);
      return;
    }
    startFrom(getTimeSecRef.current());
  }, [playing, exporting, muted, bufferVersion, startFrom, stopSource]);

  // Cleanup AudioContext completely on unmount
  useEffect(() => {
    return () => {
      renderSeqRef.current += 1;
      stopSource(true);
      bufferRef.current = null;
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      masterGainRef.current = null;
      if (ctx && ctx.state !== "closed") {
        void ctx.close().catch(() => {});
      }
    };
  }, [stopSource]);

  const unlockAudio = useCallback(() => {
    if (mutedRef.current || exportingRef.current) return;
    const ctx = ensureAudioContext();
    if (!ctx) return;
    if (ctx.state !== "running") {
      void ctx
        .resume()
        .then(() => {
          if (ctx.state === "running") {
            setNeedsUnlock(false);
            if (playingRef.current && !mutedRef.current && bufferRef.current) {
              startFrom(getTimeSecRef.current());
            }
          }
        })
        .catch(() => {});
    } else if (needsUnlock && playingRef.current && bufferRef.current) {
      setNeedsUnlock(false);
      startFrom(getTimeSecRef.current());
    }
  }, [ensureAudioContext, needsUnlock, startFrom]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      mutedRef.current = next;
      try {
        window.localStorage.setItem(MUTE_STORAGE_KEY, next ? "1" : "0");
      } catch {
        // ignore storage errors
      }
      if (!next) {
        // Unmuting is a user gesture — unlock immediately!
        const ctx = ensureAudioContext();
        if (ctx && ctx.state !== "running") {
          void ctx
            .resume()
            .then(() => {
              if (ctx.state === "running") {
                setNeedsUnlock(false);
                if (playingRef.current && !exportingRef.current && bufferRef.current) {
                  startFrom(getTimeSecRef.current());
                }
              }
            })
            .catch(() => {});
        }
      } else {
        setNeedsUnlock(false);
        stopSource(false);
      }
      return next;
    });
  }, [ensureAudioContext, startFrom, stopSource]);

  const resyncToTime = useCallback(
    (sec: number) => {
      if (!playingRef.current || exportingRef.current || mutedRef.current) return;
      if (!bufferRef.current) return;
      startFrom(sec);
    },
    [startFrom],
  );

  const getRenderedBuffer = useCallback(() => bufferRef.current, []);

  return {
    muted,
    needsUnlock,
    toggleMute,
    unlockAudio,
    resyncToTime,
    getRenderedBuffer,
  };
};
