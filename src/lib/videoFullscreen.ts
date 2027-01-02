export interface FullscreenCapableVideo {
  readyState?: number;
  webkitSupportsFullscreen?: boolean;
  requestFullscreen?: () => Promise<void> | void;
  webkitRequestFullscreen?: () => Promise<void> | void;
  webkitEnterFullscreen?: () => void;
  load?: () => void;
  pause?: () => void;
  addEventListener?: (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ) => void;
  removeEventListener?: (
    type: string,
    listener: EventListenerOrEventListenerObject,
    options?: boolean | AddEventListenerOptions,
  ) => void;
}

export interface PlayableVideo {
  play?: () => Promise<void> | void;
}

export interface TimeSyncableVideo {
  currentTime: number;
}

export type FullscreenOutcome =
  | "native"
  | "webkit-request"
  | "webkit-enter"
  | "fallback-modal";

export interface RequestVideoFullscreenOptions {
  onFallbackModal: () => void;
  metadataTimeoutMs?: number;
}

/**
 * Attempts to start playback and resolves `true` only when `play()` actually
 * succeeds (not when autoplay/playback rejects or throws).
 */
export const attemptVideoPlay = async (
  video: PlayableVideo | null | undefined,
): Promise<boolean> => {
  if (!video || typeof video.play !== "function") {
    return false;
  }
  try {
    const result = video.play();
    if (result && typeof (result as Promise<void>).then === "function") {
      await result;
    }
    return true;
  } catch {
    return false;
  }
};

/**
 * Copies playback position between two video elements safely, ignoring
 * non-finite timestamps or seek errors before metadata loads.
 */
export const syncVideoTime = (
  source: Pick<TimeSyncableVideo, "currentTime"> | null | undefined,
  target: TimeSyncableVideo | null | undefined,
): boolean => {
  if (!source || !target || !Number.isFinite(source.currentTime)) {
    return false;
  }
  try {
    target.currentTime = source.currentTime;
    return true;
  } catch {
    return false;
  }
};

/**
 * Resets a video element to 0s and attempts to start playback again.
 */
export const replayVideo = async (
  video: (PlayableVideo & Partial<TimeSyncableVideo>) | null | undefined,
): Promise<boolean> => {
  if (!video) return false;
  if ("currentTime" in video && video.currentTime !== undefined) {
    syncVideoTime({ currentTime: 0 }, video as TimeSyncableVideo);
  }
  return attemptVideoPlay(video);
};

const waitForMetadata = (
  video: FullscreenCapableVideo,
  timeoutMs: number,
): Promise<boolean> => {
  if ((video.readyState ?? 0) >= 1) return Promise.resolve(true);
  const addEventListener = video.addEventListener?.bind(video);
  if (!addEventListener) {
    return Promise.resolve(false);
  }

  return new Promise<boolean>((resolve) => {
    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener?.("loadedmetadata", onReady);
      video.removeEventListener?.("error", onError);
      resolve(ok);
    };
    const onReady = () => finish(true);
    const onError = () => finish(false);
    const timer = setTimeout(() => finish((video.readyState ?? 0) >= 1), timeoutMs);

    addEventListener("loadedmetadata", onReady, { once: true });
    addEventListener("error", onError, { once: true });
    try {
      video.load?.();
    } catch {
      finish(false);
    }
  });
};

/**
 * Attempts fullscreen playback in descending order of browser support:
 * 1. Standard Fullscreen API (`requestFullscreen`)
 * 2. Prefixed Fullscreen API (`webkitRequestFullscreen`)
 * 3. iOS Safari native video fullscreen (`webkitEnterFullscreen`, waiting for metadata if needed)
 * 4. Guaranteed in-page full-viewport lightbox modal (`onFallbackModal`) for restricted mobile WebViews.
 */
export const requestVideoFullscreen = async (
  video: FullscreenCapableVideo | null | undefined,
  options: RequestVideoFullscreenOptions,
): Promise<FullscreenOutcome> => {
  const { onFallbackModal, metadataTimeoutMs = 800 } = options;

  if (!video) {
    onFallbackModal();
    return "fallback-modal";
  }

  if (typeof video.requestFullscreen === "function") {
    try {
      await video.requestFullscreen();
      return "native";
    } catch {
      // Fall through to webkit / modal fallback
    }
  }

  if (typeof video.webkitRequestFullscreen === "function") {
    try {
      await video.webkitRequestFullscreen();
      return "webkit-request";
    } catch {
      // Fall through to iOS webkitEnterFullscreen / modal fallback
    }
  }

  if (
    typeof video.webkitEnterFullscreen === "function" &&
    video.webkitSupportsFullscreen !== false
  ) {
    const hasMetadata =
      (video.readyState ?? 0) >= 1
        ? true
        : await waitForMetadata(video, metadataTimeoutMs);

    if (hasMetadata) {
      try {
        video.webkitEnterFullscreen();
        return "webkit-enter";
      } catch {
        // Fall through to modal fallback
      }
    }
  }

  try {
    video.pause?.();
  } catch {
    // Ignore pause errors on unloaded media
  }
  onFallbackModal();
  return "fallback-modal";
};
