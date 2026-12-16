import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  Check,
  Download,
  Link2,
  Link2Off,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  RefreshCw,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from "lucide-react";
import type {
  DocVersion,
  Issue,
  LedgerEvent,
  Project,
  ProjectHighlight,
  ProjectMovieHighlights,
} from "../types";
import {
  buildMovieHighlightsFromFeed,
  buildProjectHighlightsFeed,
} from "../lib/highlightsFeed";
import {
  buildHighlightMovieTimeline,
  findEventAtTime,
  type MovieSpeed,
  type MovieTimeline,
} from "../lib/movieTimeline";
import {
  captureMovieSocialPreviewDataUrl,
  formatClock,
  MOVIE_HEIGHT,
  MOVIE_WIDTH,
  renderMovieFrame,
  type MovieTheme,
} from "../lib/movieRenderer";
import { exportProjectMovie, triggerBlobDownload } from "../lib/movieExporter";
import { useMovieSound } from "../lib/useMovieSound";
import { buildPublicMovieUrl } from "../lib/urls";

export interface ProjectMovieModalProps {
  project: Project;
  versions: DocVersion[];
  issues: Issue[];
  highlights?: ProjectHighlight[];
  events?: LedgerEvent[];
  movieHighlights: ProjectMovieHighlights[];
  isEditingHighlights?: boolean;
  onGenerateHighlights?: () => Promise<void>;
  onEnableShare?: (
    cutId?: string,
    ogImage?: string,
  ) => Promise<{ shareToken: string; shareUrl: string }>;
  onDisableShare?: (cutId?: string) => Promise<void>;
  defaultTheme: MovieTheme;
  onClose: () => void;
  onDownloaded?: (filename: string) => void;
  onNotice?: (message: string) => void;
}

const formatCutDate = (ms: number, includeTime = false): string => {
  const d = new Date(ms);
  const sameYear = d.getFullYear() === new Date().getFullYear();
  const datePart = d.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  if (!includeTime) return datePart;
  const timePart = d.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
  return `${datePart}, ${timePart}`;
};

const cutKey = (cut: ProjectMovieHighlights): string =>
  cut.id ?? `cut_${cut.generatedAt}`;

const getLatestProjectActivityAt = (
  versions: DocVersion[],
  issues: Issue[],
): number => {
  let latest = 0;
  for (const v of versions) {
    if (v.createdAt > latest) latest = v.createdAt;
  }
  for (const issue of issues) {
    if (issue.createdAt > latest) latest = issue.createdAt;
    if (issue.closedAt && issue.closedAt > latest) latest = issue.closedAt;
    for (const c of issue.comments ?? []) {
      if (c.createdAt > latest) latest = c.createdAt;
    }
  }
  return latest;
};

export const ProjectMovieModal = ({
  project,
  versions,
  issues,
  highlights = [],
  events = [],
  movieHighlights,
  isEditingHighlights = false,
  onGenerateHighlights,
  onEnableShare,
  onDisableShare,
  defaultTheme,
  onClose,
  onDownloaded,
  onNotice,
}: ProjectMovieModalProps) => {
  // Keep a stable snapshot of versions/issues/highlights for rendering while allowing new cuts & share state to stay live.
  const snapshotRef = useRef({ project, versions, issues, highlights, events });

  const liveFeedCut = useMemo(
    () =>
      buildMovieHighlightsFromFeed(
        buildProjectHighlightsFeed({
          project: snapshotRef.current.project,
          highlights: snapshotRef.current.highlights,
          versions: snapshotRef.current.versions,
          issues: snapshotRef.current.issues,
          events: snapshotRef.current.events,
        }),
        snapshotRef.current.project.id,
      ),
    [movieHighlights],
  );

  const availableCuts = useMemo(
    () => (liveFeedCut ? [...movieHighlights, liveFeedCut] : movieHighlights),
    [movieHighlights, liveFeedCut],
  );

  const [selectedCutKey, setSelectedCutKey] = useState<string | null>(() =>
    movieHighlights[0]
      ? cutKey(movieHighlights[0])
      : liveFeedCut
        ? cutKey(liveFeedCut)
        : null,
  );
  const [speed, setSpeed] = useState<MovieSpeed>("normal");
  const [movieTheme, setMovieTheme] = useState<MovieTheme>(defaultTheme);
  const [generating, setGenerating] = useState(false);
  const [confirmRegenerate, setConfirmRegenerate] = useState(false);
  const [sharingBusy, setSharingBusy] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const latestCut = movieHighlights[0] ?? null;
  const baselineGeneratedAtRef = useRef<number>(latestCut?.generatedAt ?? 0);

  const activeCut = useMemo(() => {
    if (availableCuts.length === 0) return null;
    if (selectedCutKey) {
      const found = availableCuts.find((c) => cutKey(c) === selectedCutKey);
      if (found) return found;
    }
    return availableCuts[0];
  }, [availableCuts, selectedCutKey]);

  const isLiveFeedCut = activeCut?.id === "live-feed";
  const hasCuts = activeCut != null && activeCut.beats.length > 0;
  const isBusyGenerating = generating || isEditingHighlights;

  const latestVersionNum = useMemo(
    () => versions.reduce((max, v) => Math.max(max, v.version), 0),
    [versions],
  );
  const latestActivityAt = useMemo(
    () => getLatestProjectActivityAt(versions, issues),
    [versions, issues],
  );
  const isSamePointInTime =
    latestCut != null &&
    latestVersionNum <= latestCut.sourceVersion &&
    latestActivityAt <= latestCut.generatedAt;
  const hasNewActivitySinceCut = latestCut != null && !isSamePointInTime;

  // Check if multiple cuts share the same calendar day so we include time only when needed to disambiguate
  const duplicateDates = useMemo(() => {
    const counts = new Map<string, number>();
    for (const cut of movieHighlights) {
      const d = formatCutDate(cut.generatedAt, false);
      counts.set(d, (counts.get(d) ?? 0) + 1);
    }
    return new Set(
      Array.from(counts.entries())
        .filter(([, n]) => n > 1)
        .map(([d]) => d),
    );
  }, [movieHighlights]);

  const timeline: MovieTimeline | null = useMemo(() => {
    if (!activeCut || activeCut.beats.length === 0) return null;
    return buildHighlightMovieTimeline({
      project: snapshotRef.current.project,
      versions: snapshotRef.current.versions,
      issues: snapshotRef.current.issues,
      highlights: activeCut,
      speed,
    });
  }, [activeCut, speed]);

  const showEmptyOverlay = !hasCuts;

  const stageRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [timeSec, setTimeSec] = useState(0);
  const [playing, setPlaying] = useState(() => hasCuts);
  const timeRef = useRef(0);
  const playingRef = useRef(hasCuts);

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

  // Keep native fullscreen state synced with browser Fullscreen API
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

  // Show/auto-hide fullscreen HUD whenever fullscreen or playing state changes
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
        // Ignore if already exited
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
      // Fall back to viewport-filling fullscreen if browser blocks native fullscreen
    }
    setFallbackFullscreen(true);
  }, [exitFullscreen]);

  // Auto-select & auto-play newly generated cut as soon as Claire saves it
  useEffect(() => {
    const newest = movieHighlights[0];
    if (!newest) return;
    if (newest.generatedAt > baselineGeneratedAtRef.current) {
      baselineGeneratedAtRef.current = newest.generatedAt;
      snapshotRef.current = { project, versions, issues, highlights, events };
      setGenerating(false);
      setConfirmRegenerate(false);
      setSelectedCutKey(cutKey(newest));
      timeRef.current = 0;
      setTimeSec(0);
      setPlaying(true);
    }
  }, [movieHighlights, project, versions, issues, highlights, events]);

  // Reset playback to start when switching between past cuts
  const activeKey = activeCut ? cutKey(activeCut) : null;
  useEffect(() => {
    timeRef.current = 0;
    setTimeSec(0);
    setPlaying(Boolean(activeKey));
    setCopiedLink(false);
  }, [activeKey]);

  // Clamp playback cursor whenever timeline duration changes (speed toggle)
  useEffect(() => {
    if (timeline && timeRef.current > timeline.totalDurationSec) {
      timeRef.current = 0;
      setTimeSec(0);
    }
  }, [timeline]);

  const runGenerateHighlights = async () => {
    if (!onGenerateHighlights || isBusyGenerating || exporting) return;
    setError(null);
    setConfirmRegenerate(false);
    baselineGeneratedAtRef.current = latestCut?.generatedAt ?? 0;
    setGenerating(true);
    try {
      await onGenerateHighlights();
    } catch (err) {
      setGenerating(false);
      setError(
        err instanceof Error
          ? err.message
          : "Could not wake Claire to generate highlights.",
      );
    }
  };

  const handleRequestGenerate = () => {
    if (!onGenerateHighlights || isBusyGenerating || exporting) return;
    if (isSamePointInTime) {
      setConfirmRegenerate(true);
      return;
    }
    void runGenerateHighlights();
  };

  const copyShareUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 1800);
      onNotice?.("Copied public movie link");
    } catch {
      onNotice?.(url);
    }
  };

  const handleShareClick = async () => {
    if (!activeCut || isLiveFeedCut || sharingBusy || exporting) return;
    setError(null);
    const capturePoster = async (): Promise<string | undefined> => {
      if (!timeline) return undefined;
      try {
        return (await captureMovieSocialPreviewDataUrl(timeline, movieTheme)) ?? undefined;
      } catch {
        return undefined;
      }
    };

    if (activeCut.shareToken) {
      await copyShareUrl(buildPublicMovieUrl(activeCut.shareToken));
      // Silently keep the social preview frame fresh with the latest renderer
      if (onEnableShare) {
        void capturePoster().then((ogImage) => {
          if (ogImage) {
            void onEnableShare(activeCut.id, ogImage).catch(() => {});
          }
        });
      }
      return;
    }
    if (!onEnableShare) return;
    setSharingBusy(true);
    try {
      const ogImage = await capturePoster();
      const res = await onEnableShare(activeCut.id, ogImage);
      await copyShareUrl(res.shareUrl);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not create public movie link.",
      );
    } finally {
      setSharingBusy(false);
    }
  };

  const handleUnshareClick = async () => {
    if (!activeCut || !onDisableShare || sharingBusy || exporting) return;
    setError(null);
    setSharingBusy(true);
    try {
      await onDisableShare(activeCut.id);
      setCopiedLink(false);
      onNotice?.("Public movie link disabled");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not disable public movie link.",
      );
    } finally {
      setSharingBusy(false);
    }
  };

  const drawAt = useCallback(
    (t: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      if (!timeline) {
        ctx.fillStyle = movieTheme === "dark" ? "#0a0a0a" : "#ffffff";
        ctx.fillRect(0, 0, MOVIE_WIDTH, MOVIE_HEIGHT);
        return;
      }
      renderMovieFrame(ctx, timeline, t, { theme: movieTheme });
    },
    [timeline, movieTheme],
  );

  // Re-render current frame whenever options change or fonts finish loading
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

  // Smooth preview playback loop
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

  // Keyboard controls
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const isTextInput =
        (e.target instanceof HTMLInputElement && e.target.type !== "range") ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement;
      if (isTextInput) {
        if (e.key === "Escape") {
          e.preventDefault();
          if (isFullscreenRef.current) {
            void exitFullscreen();
          } else {
            onClose();
          }
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        if (isFullscreenRef.current) {
          void exitFullscreen();
        } else if (abortRef.current) {
          abortRef.current.abort();
        } else {
          onClose();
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
        !showEmptyOverlay &&
        !exporting
      ) {
        e.preventDefault();
        void toggleFullscreen();
      } else if (
        (e.key === "m" || e.key === "M") &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !showEmptyOverlay &&
        !exporting
      ) {
        e.preventDefault();
        sound.toggleMute();
        if (isFullscreenRef.current) revealFsControls();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    onClose,
    togglePlay,
    stepEvent,
    toggleFullscreen,
    exitFullscreen,
    revealFsControls,
    showEmptyOverlay,
    exporting,
    sound,
  ]);

  // Cancel any in-flight render and exit fullscreen on unmount
  useEffect(() => {
    return () => {
      clearFsHideTimer();
      abortRef.current?.abort();
      if (document.fullscreenElement === stageRef.current) {
        void document.exitFullscreen().catch(() => {});
      }
    };
  }, [clearFsHideTimer]);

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

      const filename = `${timeline.projectSlug}-movie.${result.extension}`;
      triggerBlobDownload(result.blob, filename);
      onDownloaded?.(filename);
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

  const handleCancelExport = () => {
    abortRef.current?.abort();
  };

  const pct = Math.round(exportProgress * 100);
  const totalDurationSec = timeline?.totalDurationSec ?? 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/50 backdrop-blur-[2px] flex items-center justify-center p-4 sm:p-6"
      onClick={(e) => {
        if (e.target === e.currentTarget && !exporting) {
          onClose();
        }
      }}
    >
      <div className="bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 rounded-2xl w-full max-w-3xl overflow-hidden shadow-xl">
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="text-sm font-medium text-neutral-950 dark:text-white shrink-0">
              Project movie
            </span>
            <span className="text-neutral-300 dark:text-neutral-700">/</span>
            <span className="text-sm font-mono text-neutral-500 dark:text-neutral-400 truncate">
              {project.name}
            </span>
            {activeCut && (
              <span className="text-xs font-mono text-neutral-400 dark:text-neutral-500 shrink-0 hidden sm:inline">
                · {activeCut.beats.length}{" "}
                {activeCut.beats.length === 1 ? "highlight" : "highlights"}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Past cuts selector / creation date */}
            {availableCuts.length > 1 ? (
              <select
                aria-label="Select movie cut"
                disabled={exporting}
                value={activeKey ?? ""}
                onChange={(e) => setSelectedCutKey(e.target.value)}
                className="text-xs font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-full px-2.5 py-1 text-neutral-600 dark:text-neutral-300 hover:border-neutral-400 dark:hover:border-neutral-600 focus:outline-none cursor-pointer disabled:opacity-40"
              >
                {availableCuts.map((cut, idx) => {
                  if (cut.id === "live-feed") {
                    return (
                      <option
                        key={cutKey(cut)}
                        value={cutKey(cut)}
                        className="bg-white dark:bg-[#111111] text-neutral-950 dark:text-white"
                      >
                        Live highlights feed · {cut.beats.length}
                      </option>
                    );
                  }
                  const baseDate = formatCutDate(cut.generatedAt, false);
                  const label = formatCutDate(
                    cut.generatedAt,
                    duplicateDates.has(baseDate),
                  );
                  return (
                    <option
                      key={cutKey(cut)}
                      value={cutKey(cut)}
                      className="bg-white dark:bg-[#111111] text-neutral-950 dark:text-white"
                    >
                      {label}
                      {idx === 0 ? " (latest)" : ""} · {cut.beats.length}
                    </option>
                  );
                })}
              </select>
            ) : activeCut ? (
              <span
                className="text-xs font-mono text-neutral-400 dark:text-neutral-500 hidden sm:inline"
                title={
                  isLiveFeedCut
                    ? "Generated live from your Highlights feed"
                    : `Created ${formatCutDate(activeCut.generatedAt, true)}`
                }
              >
                {isLiveFeedCut
                  ? "Live feed"
                  : formatCutDate(activeCut.generatedAt, false)}
              </span>
            ) : null}

            {hasCuts && onGenerateHighlights && (
              <button
                type="button"
                disabled={exporting || isBusyGenerating}
                onClick={handleRequestGenerate}
                title={
                  isBusyGenerating
                    ? "Claire is cutting a new highlight reel…"
                    : hasNewActivitySinceCut
                      ? "New project updates since last cut — ask Claire to cut a new reel"
                      : "Ask Claire to cut a new highlight reel"
                }
                className="relative inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:border-neutral-400 dark:hover:border-neutral-600 disabled:opacity-40 transition-colors cursor-pointer"
              >
                <RefreshCw
                  className={`w-3 h-3 ${isBusyGenerating ? "animate-spin" : ""}`}
                />
                <span className="hidden sm:inline">
                  {isBusyGenerating ? "Editing…" : "New cut"}
                </span>
                {hasNewActivitySinceCut && !isBusyGenerating && (
                  <span
                    aria-hidden="true"
                    className="w-1.5 h-1.5 rounded-full bg-blue-500"
                  />
                )}
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (exporting) handleCancelExport();
                onClose();
              }}
              className="p-1 text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
              title="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Preview Stage */}
        <div className="p-5 space-y-4">
          {confirmRegenerate && latestCut && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-900/70 bg-amber-50/70 dark:bg-amber-950/30 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-amber-900 dark:text-amber-200 min-w-0">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <span>
                  You already have a movie for this point in time (
                  {formatCutDate(latestCut.generatedAt, false)}). Regenerate
                  anyway?
                </span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setConfirmRegenerate(false)}
                  className="px-2.5 py-1 rounded-full text-xs text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void runGenerateHighlights()}
                  className="px-3 py-1 rounded-full text-xs font-medium bg-amber-900 text-white dark:bg-amber-300 dark:text-amber-950 hover:opacity-90 cursor-pointer"
                >
                  Regenerate
                </button>
              </div>
            </div>
          )}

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
              onClick={showEmptyOverlay ? undefined : togglePlay}
              onDoubleClick={
                showEmptyOverlay || exporting
                  ? undefined
                  : () => void toggleFullscreen()
              }
              className={
                isFullscreen
                  ? `w-full h-full object-contain block ${
                      showEmptyOverlay
                        ? ""
                        : playing && !fsControlsVisible
                          ? "cursor-none"
                          : "cursor-pointer"
                    }`
                  : `w-full aspect-video rounded-xl border border-neutral-200 dark:border-neutral-800 block ${
                      movieTheme === "dark" ? "bg-[#0a0a0a]" : "bg-white"
                    } ${showEmptyOverlay ? "" : "cursor-pointer"}`
              }
            />

            {sound.needsUnlock && !showEmptyOverlay && !exporting && playing && (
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

            {isFullscreen && !showEmptyOverlay && !exporting && timeline && (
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
                    title={sound.muted ? "Unmute sound (M)" : "Mute sound (M)"}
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

            {showEmptyOverlay && !exporting && (
              <div
                className={`absolute inset-0 ${
                  isFullscreen ? "" : "rounded-xl"
                } bg-neutral-950/90 backdrop-blur-sm flex flex-col items-center justify-center text-center gap-4 px-8`}
              >
                {isBusyGenerating ? (
                  <>
                    <div className="inline-flex items-center gap-2 text-xs font-mono text-emerald-400">
                      <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
                      Claire is editing
                    </div>
                    <div className="space-y-1.5 max-w-md">
                      <p className="text-base font-medium text-white">
                        Cutting your project movie…
                      </p>
                      <p className="text-xs text-neutral-400 leading-relaxed">
                        Claire is reviewing decisions, parallel workstreams, and
                        metric wins to pick only what mattered.
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="space-y-1.5 max-w-md">
                      <p className="text-base font-medium text-white">
                        Generate your project movie with Claire
                      </p>
                      <p className="text-xs text-neutral-400 leading-relaxed">
                        Claire picks the key decisions, parallel threads, and
                        metric wins into a short watchable highlight reel.
                      </p>
                    </div>
                    {onGenerateHighlights && (
                      <button
                        type="button"
                        onClick={() => void runGenerateHighlights()}
                        className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-full bg-white text-neutral-950 hover:bg-neutral-200 transition-colors cursor-pointer"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Generate movie
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {exporting && (
              <div
                className={`absolute inset-0 ${
                  isFullscreen ? "" : "rounded-xl"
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
                  onClick={handleCancelExport}
                  className="text-xs font-mono text-neutral-300 hover:text-white cursor-pointer"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>

          {/* Scrubber & playback bar */}
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              disabled={exporting || showEmptyOverlay}
              onClick={() => stepEvent(-1)}
              className="p-1.5 rounded-full text-neutral-500 hover:text-black hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-800 disabled:opacity-40 cursor-pointer"
              title="Previous highlight (←)"
            >
              <SkipBack className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              disabled={exporting || showEmptyOverlay}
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
              disabled={exporting || showEmptyOverlay}
              onClick={() => stepEvent(1)}
              className="p-1.5 rounded-full text-neutral-500 hover:text-black hover:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:hover:bg-neutral-800 disabled:opacity-40 cursor-pointer"
              title="Next highlight (→)"
            >
              <SkipForward className="w-3.5 h-3.5" />
            </button>

            <input
              type="range"
              min={0}
              max={Math.max(0.1, totalDurationSec)}
              step={0.05}
              value={Math.min(timeSec, totalDurationSec)}
              disabled={exporting || showEmptyOverlay}
              onChange={(e) => {
                setPlaying(false);
                seekTo(Number(e.target.value));
              }}
              aria-label="Timeline position"
              className="flex-1 accent-black dark:accent-white cursor-pointer disabled:opacity-40"
            />

            <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400 tabular-nums shrink-0">
              {formatClock(timeSec)} / {formatClock(totalDurationSec)}
            </span>

            <button
              type="button"
              disabled={exporting || showEmptyOverlay}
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
              disabled={exporting || showEmptyOverlay}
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

          {/* Controls, Share & Download Footer */}
          <div className="pt-2 border-t border-neutral-100 dark:border-neutral-800/80 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              {/* Pacing */}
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

              {/* Theme */}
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
              {onEnableShare && (
                activeCut?.shareToken ? (
                  <div className="inline-flex items-center rounded-full border border-neutral-200 dark:border-neutral-800 overflow-hidden">
                    <button
                      type="button"
                      disabled={exporting || sharingBusy}
                      onClick={() => void handleShareClick()}
                      title="Copy public link to this movie"
                      className="inline-flex items-center gap-1.5 pl-3 pr-2.5 py-2 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:text-black dark:hover:text-white hover:bg-neutral-50 dark:hover:bg-neutral-900 disabled:opacity-40 transition-colors cursor-pointer"
                    >
                      {copiedLink ? (
                        <>
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                          Copied
                        </>
                      ) : (
                        <>
                          <span
                            aria-hidden="true"
                            className="w-1.5 h-1.5 rounded-full bg-emerald-500"
                          />
                          Copy link
                        </>
                      )}
                    </button>
                    {onDisableShare && (
                      <button
                        type="button"
                        disabled={exporting || sharingBusy}
                        onClick={() => void handleUnshareClick()}
                        aria-label="Disable public link"
                        title="Disable public link"
                        className="pl-1.5 pr-2.5 py-2 border-l border-neutral-200 dark:border-neutral-800 text-neutral-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-neutral-50 dark:hover:bg-neutral-900 disabled:opacity-40 transition-colors cursor-pointer"
                      >
                        <Link2Off className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                ) : (
                  <button
                    type="button"
                    disabled={
                      exporting ||
                      showEmptyOverlay ||
                      sharingBusy ||
                      isLiveFeedCut
                    }
                    onClick={() => void handleShareClick()}
                    title={
                      isLiveFeedCut
                        ? "Save a curated cut first to create a public share link"
                        : "Create and copy a public link to this movie"
                    }
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:border-neutral-400 dark:hover:border-neutral-600 disabled:opacity-40 transition-colors cursor-pointer"
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    {sharingBusy ? "Sharing…" : "Share"}
                  </button>
                )
              )}

              <button
                type="button"
                disabled={exporting || showEmptyOverlay}
                onClick={() => void handleDownload()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-40 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                {exporting ? `Rendering ${pct}%…` : "Download movie"}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ProjectMovieModal;
