import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Download,
  Link2,
  Maximize2,
  Minimize2,
  Moon,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Sun,
  Volume2,
  VolumeX,
} from "lucide-react";
import { api } from "../api";
import type { PublicMoviePayload } from "../types";
import {
  buildPublicHighlightMovieTimeline,
  findEventAtTime,
  type MovieSpeed,
} from "../lib/movieTimeline";
import {
  formatClock,
  MOVIE_HEIGHT,
  MOVIE_WIDTH,
  renderMovieFrame,
  type MovieTheme,
} from "../lib/movieRenderer";
import { exportProjectMovie, triggerBlobDownload } from "../lib/movieExporter";
import { useMovieSound } from "../lib/useMovieSound";

export interface PublicMoviePageProps {
  token: string;
  theme: "light" | "dark";
  onToggleTheme: () => void;
}

export const PublicMoviePage = ({
  token,
  theme,
  onToggleTheme,
}: PublicMoviePageProps) => {
  const [movie, setMovie] = useState<PublicMoviePayload | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "not_found">(
    "loading",
  );
  const [speed, setSpeed] = useState<MovieSpeed>("normal");
  const [movieTheme, setMovieTheme] = useState<MovieTheme>(theme);
  const [copied, setCopied] = useState(false);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [timeSec, setTimeSec] = useState(0);
  const [playing, setPlaying] = useState(false);
  const timeRef = useRef(0);
  const playingRef = useRef(false);

  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [fallbackFullscreen, setFallbackFullscreen] = useState(false);
  const isFullscreen = nativeFullscreen || fallbackFullscreen;
  const isFullscreenRef = useRef(false);
  const [fsControlsVisible, setFsControlsVisible] = useState(true);
  const fsHoveringControlsRef = useRef(false);
  const fsHideTimerRef = useRef<number | null>(null);

  const [exporting, setExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    setStatus("loading");
    setMovie(null);
    api
      .getPublicMovie(token)
      .then((res) => {
        if (!active) return;
        setMovie(res.movie);
        setStatus("ready");
        timeRef.current = 0;
        setTimeSec(0);
        setPlaying(true);
        document.title = `${res.movie.projectName} — Project Movie · declare`;
      })
      .catch(() => {
        if (!active) return;
        setStatus("not_found");
        document.title = "Project Movie · declare";
      });
    return () => {
      active = false;
    };
  }, [token]);

  const timeline = useMemo(
    () => (movie ? buildPublicHighlightMovieTimeline(movie, speed) : null),
    [movie, speed],
  );

  const sound = useMovieSound({
    timeline,
    playing,
    exporting,
    getTimeSec: () => timeRef.current,
  });

  useEffect(() => {
    playingRef.current = playing;
  }, [playing]);

  useEffect(() => {
    isFullscreenRef.current = isFullscreen;
  }, [isFullscreen]);

  const clearFsHideTimer = useCallback(() => {
    if (fsHideTimerRef.current !== null) {
      window.clearTimeout(fsHideTimerRef.current);
      fsHideTimerRef.current = null;
    }
  }, []);

  const scheduleFsHide = useCallback(() => {
    clearFsHideTimer();
    if (
      !isFullscreenRef.current ||
      !playingRef.current ||
      fsHoveringControlsRef.current
    ) {
      return;
    }
    fsHideTimerRef.current = window.setTimeout(() => {
      if (
        isFullscreenRef.current &&
        playingRef.current &&
        !fsHoveringControlsRef.current
      ) {
        setFsControlsVisible(false);
      }
    }, 2400);
  }, [clearFsHideTimer]);

  const revealFsControls = useCallback(() => {
    setFsControlsVisible(true);
    scheduleFsHide();
  }, [scheduleFsHide]);

  useEffect(() => {
    const syncFullscreen = () => {
      const fsEl =
        document.fullscreenElement ??
        (document as Document & { webkitFullscreenElement?: Element | null })
          .webkitFullscreenElement ??
        null;
      setNativeFullscreen(fsEl !== null && fsEl === stageRef.current);
    };
    document.addEventListener("fullscreenchange", syncFullscreen);
    document.addEventListener("webkitfullscreenchange", syncFullscreen);
    return () => {
      document.removeEventListener("fullscreenchange", syncFullscreen);
      document.removeEventListener("webkitfullscreenchange", syncFullscreen);
    };
  }, []);

  useEffect(() => {
    if (!isFullscreen) {
      clearFsHideTimer();
      setFsControlsVisible(true);
      return;
    }
    setFsControlsVisible(true);
    if (playing) {
      scheduleFsHide();
    } else {
      clearFsHideTimer();
    }
    return clearFsHideTimer;
  }, [isFullscreen, playing, clearFsHideTimer, scheduleFsHide]);

  const exitFullscreen = useCallback(async () => {
    setFallbackFullscreen(false);
    const doc = document as Document & {
      webkitFullscreenElement?: Element | null;
      webkitExitFullscreen?: () => Promise<void> | void;
    };
    if (doc.fullscreenElement || doc.webkitFullscreenElement) {
      try {
        if (doc.exitFullscreen) {
          await doc.exitFullscreen();
        } else if (doc.webkitExitFullscreen) {
          await doc.webkitExitFullscreen();
        }
      } catch {
        // ignore
      }
    }
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (isFullscreenRef.current) {
      await exitFullscreen();
      return;
    }
    const el = stageRef.current as
      | (HTMLDivElement & {
          webkitRequestFullscreen?: () => Promise<void> | void;
        })
      | null;
    if (!el) return;
    try {
      if (el.requestFullscreen) {
        await el.requestFullscreen();
        return;
      }
      if (el.webkitRequestFullscreen) {
        await el.webkitRequestFullscreen();
        return;
      }
    } catch {
      // fall back to viewport-filling fullscreen
    }
    setFallbackFullscreen(true);
  }, [exitFullscreen]);

  useEffect(() => {
    if (timeline && timeRef.current > timeline.totalDurationSec) {
      timeRef.current = 0;
      setTimeSec(0);
    }
  }, [timeline]);

  const drawAt = useCallback(
    (t: number) => {
      if (!timeline) return;
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      renderMovieFrame(ctx, timeline, t, { theme: movieTheme });
    },
    [timeline, movieTheme],
  );

  useEffect(() => {
    drawAt(timeRef.current);
    let active = true;
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (active) drawAt(timeRef.current);
      });
    }
    return () => {
      active = false;
    };
  }, [drawAt]);

  useEffect(() => {
    if (!playing || exporting || !timeline) return;
    let rafId = 0;
    let lastPerf = performance.now();

    const loop = (now: number) => {
      const dt = Math.min(0.1, (now - lastPerf) / 1000);
      lastPerf = now;

      let next = timeRef.current + dt;
      if (next >= timeline.totalDurationSec) {
        next = timeline.totalDurationSec;
        timeRef.current = next;
        setTimeSec(next);
        drawAt(next);
        setPlaying(false);
        return;
      }

      timeRef.current = next;
      setTimeSec(next);
      drawAt(next);
      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [playing, exporting, timeline, drawAt]);

  const seekTo = useCallback(
    (nextSec: number) => {
      if (!timeline) return;
      const clamped = Math.max(0, Math.min(timeline.totalDurationSec, nextSec));
      timeRef.current = clamped;
      setTimeSec(clamped);
      drawAt(clamped);
      sound.resyncToTime(clamped);
    },
    [timeline, drawAt, sound],
  );

  const togglePlay = useCallback(() => {
    if (exporting || !timeline) return;
    sound.unlockAudio();
    if (
      !playingRef.current &&
      timeRef.current >= timeline.totalDurationSec - 0.05
    ) {
      seekTo(0);
    }
    setPlaying((p) => !p);
  }, [exporting, timeline, seekTo, sound]);

  const stepEvent = useCallback(
    (dir: -1 | 1) => {
      if (!timeline || timeline.events.length === 0) return;
      const state = findEventAtTime(timeline, timeRef.current);
      if (dir === 1) {
        if (state.phase === "intro") {
          seekTo(timeline.events[0].startSec + 0.02);
        } else if (state.phase === "event") {
          const nextIdx = state.event.index + 1;
          if (nextIdx < timeline.events.length) {
            seekTo(timeline.events[nextIdx].startSec + 0.02);
          } else {
            seekTo(timeline.totalDurationSec - timeline.outroDurationSec + 0.02);
          }
        }
      } else {
        if (state.phase === "outro") {
          const last = timeline.events[timeline.events.length - 1];
          seekTo(last.startSec + 0.02);
        } else if (state.phase === "event") {
          if (state.localSec > 0.6) {
            seekTo(state.event.startSec + 0.02);
          } else if (state.event.index > 0) {
            seekTo(timeline.events[state.event.index - 1].startSec + 0.02);
          } else {
            seekTo(0);
          }
        } else {
          seekTo(0);
        }
      }
    },
    [timeline, seekTo],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isTextInput =
        (e.target instanceof HTMLInputElement && e.target.type !== "range") ||
        e.target instanceof HTMLTextAreaElement;
      if (isTextInput) return;

      if (e.key === "Escape") {
        if (isFullscreenRef.current) {
          e.preventDefault();
          void exitFullscreen();
        } else if (abortRef.current) {
          e.preventDefault();
          abortRef.current.abort();
        }
      } else if (e.key === " ") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        stepEvent(1);
        if (isFullscreenRef.current) revealFsControls();
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        stepEvent(-1);
        if (isFullscreenRef.current) revealFsControls();
      } else if (
        (e.key === "f" || e.key === "F") &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !exporting &&
        timeline
      ) {
        e.preventDefault();
        void toggleFullscreen();
      } else if (
        (e.key === "m" || e.key === "M") &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !exporting &&
        timeline
      ) {
        e.preventDefault();
        sound.toggleMute();
        if (isFullscreenRef.current) revealFsControls();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    togglePlay,
    stepEvent,
    toggleFullscreen,
    exitFullscreen,
    revealFsControls,
    exporting,
    timeline,
    sound,
  ]);

  useEffect(() => {
    return () => {
      clearFsHideTimer();
      abortRef.current?.abort();
      if (document.fullscreenElement === stageRef.current) {
        void document.exitFullscreen().catch(() => {});
      }
    };
  }, [clearFsHideTimer]);

  const handleCopyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const handleDownload = async () => {
    if (exporting || !timeline) return;
    setError(null);
    setPlaying(false);
    setExporting(true);
    setExportProgress(0);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const result = await exportProjectMovie({
        timeline,
        renderOptions: { theme: movieTheme },
        includeAudio: !sound.muted,
        audioBuffer: sound.getRenderedBuffer(),
        onProgress: (p) => setExportProgress(p),
        signal: controller.signal,
      });
      const filename = `${timeline.projectSlug}-highlights.${result.extension}`;
      triggerBlobDownload(result.blob, filename);
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        return;
      }
      setError(
        err instanceof Error ? err.message : "Could not export movie.",
      );
    } finally {
      abortRef.current = null;
      setExporting(false);
    }
  };

  const pct = Math.round(exportProgress * 100);

  return (
    <div className="min-h-screen bg-white dark:bg-[#0a0a0a] text-neutral-950 dark:text-neutral-100 flex flex-col">
      {/* Minimal Header */}
      <header className="px-5 sm:px-8 h-14 border-b border-neutral-100 dark:border-neutral-900 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <a
            href="/"
            className="text-sm font-semibold tracking-tight text-neutral-950 dark:text-white hover:opacity-80 shrink-0"
          >
            declare
          </a>
          {movie && (
            <>
              <span className="text-neutral-300 dark:text-neutral-700">/</span>
              <span className="text-sm font-mono text-neutral-600 dark:text-neutral-300 truncate">
                {movie.projectName}
              </span>
              <span className="text-xs font-mono text-neutral-400 dark:text-neutral-500 shrink-0 hidden sm:inline">
                · {movie.highlights.beats.length}{" "}
                {movie.highlights.beats.length === 1
                  ? "highlight"
                  : "highlights"}
              </span>
            </>
          )}
        </div>

        <div className="flex items-center gap-3 shrink-0">
          <a
            href="/how-it-works"
            className="text-xs text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors"
          >
            How it works
          </a>
          <button
            type="button"
            onClick={onToggleTheme}
            className="p-1.5 rounded-full text-neutral-500 hover:text-black hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors cursor-pointer"
            title={theme === "dark" ? "Light mode" : "Dark mode"}
            aria-label={theme === "dark" ? "Light mode" : "Dark mode"}
          >
            {theme === "dark" ? (
              <Sun className="w-4 h-4" />
            ) : (
              <Moon className="w-4 h-4" />
            )}
          </button>
        </div>
      </header>

      {/* Main Stage */}
      <main className="flex-1 flex flex-col items-center justify-center px-4 sm:px-8 py-8">
        {status === "loading" && (
          <p className="text-sm font-mono text-neutral-400 dark:text-neutral-500">
            Loading project movie…
          </p>
        )}

        {status === "not_found" && (
          <div className="text-center space-y-4 max-w-sm">
            <h1 className="text-lg font-medium text-neutral-950 dark:text-white">
              Movie link unavailable
            </h1>
            <p className="text-sm text-neutral-500 dark:text-neutral-400 leading-relaxed">
              This project movie link may have been disabled or doesn&apos;t
              exist.
            </p>
            <a
              href="/"
              className="inline-flex items-center px-4 py-2 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity"
            >
              Go to declare
            </a>
          </div>
        )}

        {status === "ready" && movie && timeline && (
          <div className="w-full max-w-4xl space-y-4">
            <div
              ref={stageRef}
              onMouseMove={isFullscreen ? revealFsControls : undefined}
              className={
                isFullscreen
                  ? `${
                      fallbackFullscreen
                        ? "fixed inset-0 z-[60]"
                        : "relative w-full h-full"
                    } flex items-center justify-center select-none ${
                      movieTheme === "dark" ? "bg-[#0a0a0a]" : "bg-white"
                    } ${playing && !fsControlsVisible ? "cursor-none" : ""}`
                  : "relative"
              }
            >
              <canvas
                ref={canvasRef}
                width={MOVIE_WIDTH}
                height={MOVIE_HEIGHT}
                onClick={togglePlay}
                onDoubleClick={
                  exporting ? undefined : () => void toggleFullscreen()
                }
                className={
                  isFullscreen
                    ? `w-full h-full object-contain block ${
                        playing && !fsControlsVisible
                          ? "cursor-none"
                          : "cursor-pointer"
                      }`
                    : `w-full aspect-video rounded-2xl border border-neutral-200 dark:border-neutral-800 shadow-sm block ${
                        movieTheme === "dark" ? "bg-[#0a0a0a]" : "bg-white"
                      } cursor-pointer`
                }
              />

              {sound.needsUnlock && !exporting && playing && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    sound.unlockAudio();
                  }}
                  className={`absolute top-3.5 right-3.5 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-medium border backdrop-blur-md shadow-sm transition-opacity cursor-pointer ${
                    movieTheme === "dark"
                      ? "bg-neutral-950/80 border-white/15 text-neutral-100 hover:bg-neutral-900"
                      : "bg-white/90 border-neutral-200 text-neutral-900 hover:bg-white"
                  }`}
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  Click for sound
                </button>
              )}

              {isFullscreen && !exporting && (
                <div
                  className={`absolute inset-x-0 bottom-6 flex justify-center px-6 pointer-events-none transition-opacity duration-200 ${
                    fsControlsVisible ? "opacity-100" : "opacity-0"
                  }`}
                >
                  <div
                    onClick={(e) => e.stopPropagation()}
                    onMouseEnter={() => {
                      fsHoveringControlsRef.current = true;
                      clearFsHideTimer();
                      setFsControlsVisible(true);
                    }}
                    onMouseLeave={() => {
                      fsHoveringControlsRef.current = false;
                      scheduleFsHide();
                    }}
                    className={`pointer-events-auto w-full max-w-2xl px-3.5 py-2 rounded-full border backdrop-blur-md shadow-2xl flex items-center gap-2.5 ${
                      movieTheme === "dark"
                        ? "bg-neutral-950/85 border-white/15 text-white"
                        : "bg-white/90 border-neutral-200 text-neutral-950"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => stepEvent(-1)}
                      className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                        movieTheme === "dark"
                          ? "text-neutral-300 hover:text-white hover:bg-white/10"
                          : "text-neutral-600 hover:text-black hover:bg-black/5"
                      }`}
                      title="Previous highlight (←)"
                    >
                      <SkipBack className="w-3.5 h-3.5" />
                    </button>

                    <button
                      type="button"
                      onClick={togglePlay}
                      className={`inline-flex items-center justify-center w-8 h-8 rounded-full hover:opacity-90 cursor-pointer shrink-0 ${
                        movieTheme === "dark"
                          ? "bg-white text-[#0a0a0a]"
                          : "bg-black text-white"
                      }`}
                      title={playing ? "Pause (Space)" : "Play (Space)"}
                    >
                      {playing ? (
                        <Pause className="w-3.5 h-3.5" />
                      ) : (
                        <Play className="w-3.5 h-3.5 ml-0.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => stepEvent(1)}
                      className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                        movieTheme === "dark"
                          ? "text-neutral-300 hover:text-white hover:bg-white/10"
                          : "text-neutral-600 hover:text-black hover:bg-black/5"
                      }`}
                      title="Next highlight (→)"
                    >
                      <SkipForward className="w-3.5 h-3.5" />
                    </button>

                    <input
                      type="range"
                      min={0}
                      max={Math.max(0.1, timeline.totalDurationSec)}
                      step={0.05}
                      value={Math.min(timeSec, timeline.totalDurationSec)}
                      onChange={(e) => {
                        setPlaying(false);
                        seekTo(Number(e.target.value));
                      }}
                      aria-label="Timeline position"
                      className={`flex-1 cursor-pointer ${
                        movieTheme === "dark" ? "accent-white" : "accent-black"
                      }`}
                    />

                    <span
                      className={`text-xs font-mono tabular-nums shrink-0 ${
                        movieTheme === "dark"
                          ? "text-neutral-300"
                          : "text-neutral-600"
                      }`}
                    >
                      {formatClock(timeSec)} /{" "}
                      {formatClock(timeline.totalDurationSec)}
                    </span>

                    <button
                      type="button"
                      onClick={sound.toggleMute}
                      aria-label={sound.muted ? "Unmute sound" : "Mute sound"}
                      title={
                        sound.muted ? "Unmute sound (M)" : "Mute sound (M)"
                      }
                      className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                        movieTheme === "dark"
                          ? "text-neutral-300 hover:text-white hover:bg-white/10"
                          : "text-neutral-600 hover:text-black hover:bg-black/5"
                      }`}
                    >
                      {sound.muted ? (
                        <VolumeX className="w-3.5 h-3.5" />
                      ) : (
                        <Volume2 className="w-3.5 h-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => void exitFullscreen()}
                      aria-label="Exit fullscreen"
                      title="Exit fullscreen (F)"
                      className={`p-1.5 rounded-full transition-colors cursor-pointer ${
                        movieTheme === "dark"
                          ? "text-neutral-300 hover:text-white hover:bg-white/10"
                          : "text-neutral-600 hover:text-black hover:bg-black/5"
                      }`}
                    >
                      <Minimize2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}

              {exporting && (
                <div
                  className={`absolute inset-0 ${
                    isFullscreen ? "" : "rounded-2xl"
                  } bg-black/60 backdrop-blur-[2px] flex flex-col items-center justify-center gap-3 px-8`}
                >
                  <div className="text-sm font-mono text-white">
                    Rendering video · {pct}%
                  </div>
                  <div className="w-full max-w-xs h-1.5 rounded-full bg-white/15 overflow-hidden">
                    <div
                      className="h-full bg-white rounded-full transition-[width] duration-100"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => abortRef.current?.abort()}
                    className="text-xs font-mono text-neutral-300 hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                </div>
              )}
            </div>

            {/* Playback bar */}
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                disabled={exporting}
                onClick={() => stepEvent(-1)}
                className="p-1.5 rounded-full text-neutral-500 hover:text-black hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-800 disabled:opacity-40 cursor-pointer"
                title="Previous highlight (←)"
              >
                <SkipBack className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                disabled={exporting}
                onClick={togglePlay}
                className="inline-flex items-center justify-center w-8 h-8 rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-40 cursor-pointer shrink-0"
                title={playing ? "Pause (Space)" : "Play (Space)"}
              >
                {playing ? (
                  <Pause className="w-3.5 h-3.5" />
                ) : (
                  <Play className="w-3.5 h-3.5 ml-0.5" />
                )}
              </button>

              <button
                type="button"
                disabled={exporting}
                onClick={() => stepEvent(1)}
                className="p-1.5 rounded-full text-neutral-500 hover:text-black hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-800 disabled:opacity-40 cursor-pointer"
                title="Next highlight (→)"
              >
                <SkipForward className="w-3.5 h-3.5" />
              </button>

              <input
                type="range"
                min={0}
                max={Math.max(0.1, timeline.totalDurationSec)}
                step={0.05}
                value={Math.min(timeSec, timeline.totalDurationSec)}
                disabled={exporting}
                onChange={(e) => {
                  setPlaying(false);
                  seekTo(Number(e.target.value));
                }}
                aria-label="Timeline position"
                className="flex-1 accent-black dark:accent-white cursor-pointer"
              />

              <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400 tabular-nums shrink-0">
                {formatClock(timeSec)} /{" "}
                {formatClock(timeline.totalDurationSec)}
              </span>

              <button
                type="button"
                disabled={exporting}
                onClick={sound.toggleMute}
                aria-label={sound.muted ? "Unmute sound" : "Mute sound"}
                title={sound.muted ? "Unmute sound (M)" : "Mute sound (M)"}
                className="p-1.5 rounded-full text-neutral-500 hover:text-black hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-800 disabled:opacity-40 cursor-pointer shrink-0"
              >
                {sound.muted ? (
                  <VolumeX className="w-3.5 h-3.5" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5" />
                )}
              </button>

              <button
                type="button"
                disabled={exporting}
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? "Exit fullscreen" : "Fullscreen"}
                title={isFullscreen ? "Exit fullscreen (F)" : "Fullscreen (F)"}
                className="p-1.5 rounded-full text-neutral-500 hover:text-black hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-800 disabled:opacity-40 cursor-pointer shrink-0"
              >
                {isFullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            {error && (
              <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
            )}

            {/* Controls bar */}
            <div className="pt-2 border-t border-neutral-100 dark:border-neutral-900 flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center rounded-full border border-neutral-200 dark:border-neutral-800 p-0.5 text-xs">
                  {(["fast", "normal", "slow"] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      disabled={exporting}
                      onClick={() => setSpeed(s)}
                      className={`px-2.5 py-1 rounded-full capitalize transition-colors cursor-pointer disabled:opacity-40 ${
                        speed === s
                          ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                          : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>

                <div className="inline-flex items-center rounded-full border border-neutral-200 dark:border-neutral-800 p-0.5 text-xs">
                  {(["dark", "light"] as const).map((t) => (
                    <button
                      key={t}
                      type="button"
                      disabled={exporting}
                      onClick={() => setMovieTheme(t)}
                      className={`px-2.5 py-1 rounded-full capitalize transition-colors cursor-pointer disabled:opacity-40 ${
                        movieTheme === t
                          ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                          : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                      }`}
                    >
                      {t}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyLink()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Link2 className="w-3.5 h-3.5" />
                      Copy link
                    </>
                  )}
                </button>

                <button
                  type="button"
                  disabled={exporting}
                  onClick={() => void handleDownload()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  {exporting ? `Rendering ${pct}%…` : "Download movie"}
                </button>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};

export default PublicMoviePage;
