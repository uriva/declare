import { ArrayBufferTarget, Muxer } from "mp4-muxer";
import {
  MOVIE_FPS,
  MOVIE_HEIGHT,
  MOVIE_WIDTH,
  renderMovieFrame,
  type MovieRenderOptions,
} from "./movieRenderer";
import type { MovieTimeline } from "./movieTimeline";
import { renderMovieSoundtrackBuffer } from "./movieAudio";

export interface ExportMovieOptions {
  timeline: MovieTimeline;
  renderOptions: MovieRenderOptions;
  fps?: number;
  includeAudio?: boolean;
  audioBuffer?: AudioBuffer | null;
  onProgress?: (progress: number) => void;
  signal?: AbortSignal;
}

export interface ExportMovieResult {
  blob: Blob;
  extension: "mp4" | "webm";
  mimeType: string;
  method: "webcodecs" | "mediarecorder";
  hasAudio: boolean;
}

const H264_CODEC_CANDIDATES = [
  "avc1.4d002a", // Main Profile, Level 4.2 (1080p/720p)
  "avc1.640028", // High Profile, Level 4.0
  "avc1.42001f", // Baseline Profile, Level 3.1
];

const probeH264Config = async (
  width: number,
  height: number,
  fps: number,
): Promise<VideoEncoderConfig | null> => {
  if (
    typeof window === "undefined" ||
    typeof VideoEncoder === "undefined" ||
    typeof VideoFrame === "undefined"
  ) {
    return null;
  }

  for (const codec of H264_CODEC_CANDIDATES) {
    const config: VideoEncoderConfig = {
      codec,
      width,
      height,
      bitrate: 4_500_000,
      framerate: fps,
    };
    try {
      const support = await VideoEncoder.isConfigSupported(config);
      if (support.supported) {
        return support.config ?? config;
      }
    } catch {
      // Try next codec candidate
    }
  }
  return null;
};

interface ProbedAudioCodec {
  muxerCodec: "aac" | "opus";
  encoderConfig: AudioEncoderConfig;
  sampleRate: number;
}

const probeAudioEncoderConfig = async (): Promise<ProbedAudioCodec | null> => {
  if (
    typeof window === "undefined" ||
    typeof AudioEncoder === "undefined" ||
    typeof AudioData === "undefined"
  ) {
    return null;
  }

  const candidates: ProbedAudioCodec[] = [
    {
      muxerCodec: "aac",
      sampleRate: 44_100,
      encoderConfig: {
        codec: "mp4a.40.2",
        numberOfChannels: 2,
        sampleRate: 44_100,
        bitrate: 128_000,
      },
    },
    {
      muxerCodec: "opus",
      sampleRate: 48_000,
      encoderConfig: {
        codec: "opus",
        numberOfChannels: 2,
        sampleRate: 48_000,
        bitrate: 128_000,
      },
    },
  ];

  for (const candidate of candidates) {
    try {
      const support = await AudioEncoder.isConfigSupported(
        candidate.encoderConfig,
      );
      if (support.supported) {
        return {
          ...candidate,
          encoderConfig: support.config ?? candidate.encoderConfig,
        };
      }
    } catch {
      // Try next codec
    }
  }
  return null;
};

interface EncodedAudioBundle {
  muxerCodec: "aac" | "opus";
  sampleRate: number;
  numberOfChannels: number;
  chunks: Array<{ chunk: EncodedAudioChunk; meta?: EncodedAudioChunkMetadata }>;
}

const encodeSoundtrackForMp4 = async (
  timeline: MovieTimeline,
  cachedBuffer?: AudioBuffer | null,
  signal?: AbortSignal,
): Promise<EncodedAudioBundle | null> => {
  const probed = await probeAudioEncoderConfig();
  if (!probed) return null;

  try {
    const buffer =
      cachedBuffer &&
      cachedBuffer.sampleRate === probed.sampleRate &&
      cachedBuffer.numberOfChannels >= 2
        ? cachedBuffer
        : await renderMovieSoundtrackBuffer(timeline, probed.sampleRate);

    if (signal?.aborted) {
      throw new DOMException("Export cancelled", "AbortError");
    }

    const chunks: Array<{
      chunk: EncodedAudioChunk;
      meta?: EncodedAudioChunkMetadata;
    }> = [];
    let encodeError: Error | null = null;

    const encoder = new AudioEncoder({
      output: (chunk, meta) => {
        chunks.push({ chunk, meta });
      },
      error: (err) => {
        encodeError = err instanceof Error ? err : new Error(String(err));
      },
    });

    encoder.configure(probed.encoderConfig);

    const left = buffer.getChannelData(0);
    const right =
      buffer.numberOfChannels > 1 ? buffer.getChannelData(1) : left;
    const totalSamples = buffer.length;
    const blockSize = 4096;

    try {
      for (let offset = 0; offset < totalSamples; offset += blockSize) {
        if (signal?.aborted) {
          throw new DOMException("Export cancelled", "AbortError");
        }
        if (encodeError) throw encodeError;

        const frames = Math.min(blockSize, totalSamples - offset);
        const planar = new Float32Array(frames * 2);
        planar.set(left.subarray(offset, offset + frames), 0);
        planar.set(right.subarray(offset, offset + frames), frames);

        const audioData = new AudioData({
          format: "f32-planar",
          sampleRate: probed.sampleRate,
          numberOfFrames: frames,
          numberOfChannels: 2,
          timestamp: Math.round((offset / probed.sampleRate) * 1_000_000),
          data: planar,
        });
        encoder.encode(audioData);
        audioData.close();
      }

      if (encodeError) throw encodeError;
      await encoder.flush();
    } finally {
      if (encoder.state !== "closed") {
        encoder.close();
      }
    }

    if (chunks.length === 0) return null;
    return {
      muxerCodec: probed.muxerCodec,
      sampleRate: probed.sampleRate,
      numberOfChannels: 2,
      chunks,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") {
      throw err;
    }
    console.warn("[movie] Skipping MP4 audio track:", err);
    return null;
  }
};

const yieldToMain = (): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, 0));

const exportViaWebCodecs = async (
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  timeline: MovieTimeline,
  renderOptions: MovieRenderOptions,
  config: VideoEncoderConfig,
  fps: number,
  includeAudio: boolean,
  cachedAudioBuffer?: AudioBuffer | null,
  onProgress?: (progress: number) => void,
  signal?: AbortSignal,
): Promise<ExportMovieResult> => {
  const totalFrames = Math.max(1, Math.ceil(timeline.totalDurationSec * fps));
  const frameDurationUs = Math.round(1_000_000 / fps);

  const audioBundle = includeAudio
    ? await encodeSoundtrackForMp4(timeline, cachedAudioBuffer, signal)
    : null;

  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: "avc",
      width: MOVIE_WIDTH,
      height: MOVIE_HEIGHT,
      frameRate: fps,
    },
    ...(audioBundle
      ? {
          audio: {
            codec: audioBundle.muxerCodec,
            numberOfChannels: audioBundle.numberOfChannels,
            sampleRate: audioBundle.sampleRate,
          },
        }
      : {}),
    fastStart: "in-memory",
    firstTimestampBehavior: "offset",
  });

  if (audioBundle) {
    for (const item of audioBundle.chunks) {
      muxer.addAudioChunk(item.chunk, item.meta);
    }
  }

  let encodeError: Error | null = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encodeError = err instanceof Error ? err : new Error(String(err));
    },
  });

  encoder.configure(config);

  try {
    for (let frame = 0; frame < totalFrames; frame++) {
      if (signal?.aborted) {
        throw new DOMException("Export cancelled", "AbortError");
      }
      if (encodeError) {
        throw encodeError;
      }

      const timeSec = frame / fps;
      renderMovieFrame(ctx, timeline, timeSec, renderOptions);

      const videoFrame = new VideoFrame(canvas, {
        timestamp: frame * frameDurationUs,
        duration: frameDurationUs,
      });

      const keyFrame = frame % (fps * 2) === 0;
      encoder.encode(videoFrame, { keyFrame });
      videoFrame.close();

      // Apply light backpressure so memory stays bounded
      while (encoder.encodeQueueSize > 8) {
        if (signal?.aborted) {
          throw new DOMException("Export cancelled", "AbortError");
        }
        if (encodeError) throw encodeError;
        await new Promise((r) => setTimeout(r, 8));
      }

      if (frame % 4 === 0 || frame === totalFrames - 1) {
        onProgress?.((frame + 1) / totalFrames);
        await yieldToMain();
      }
    }

    if (encodeError) throw encodeError;
    await encoder.flush();
    muxer.finalize();
  } finally {
    if (encoder.state !== "closed") {
      encoder.close();
    }
  }

  const blob = new Blob([target.buffer], { type: "video/mp4" });
  return {
    blob,
    extension: "mp4",
    mimeType: "video/mp4",
    method: "webcodecs",
    hasAudio: Boolean(audioBundle),
  };
};

const pickRecorderMime = (
  hasAudio: boolean,
): { mimeType: string; extension: "mp4" | "webm" } => {
  if (typeof MediaRecorder === "undefined") {
    throw new Error("Video recording is not supported in this browser.");
  }
  const candidates: Array<{ mimeType: string; extension: "mp4" | "webm" }> =
    hasAudio
      ? [
          { mimeType: "video/mp4;codecs=avc1,mp4a.40.2", extension: "mp4" },
          { mimeType: "video/webm;codecs=vp9,opus", extension: "webm" },
          { mimeType: "video/webm;codecs=vp8,opus", extension: "webm" },
          { mimeType: "video/webm", extension: "webm" },
        ]
      : [
          { mimeType: "video/mp4;codecs=avc1", extension: "mp4" },
          { mimeType: "video/mp4", extension: "mp4" },
          { mimeType: "video/webm;codecs=vp9", extension: "webm" },
          { mimeType: "video/webm;codecs=vp8", extension: "webm" },
          { mimeType: "video/webm", extension: "webm" },
        ];
  for (const c of candidates) {
    if (MediaRecorder.isTypeSupported(c.mimeType)) return c;
  }
  return { mimeType: "", extension: "webm" };
};

const exportViaMediaRecorder = async (
  canvas: HTMLCanvasElement,
  ctx: CanvasRenderingContext2D,
  timeline: MovieTimeline,
  renderOptions: MovieRenderOptions,
  fps: number,
  includeAudio: boolean,
  cachedAudioBuffer?: AudioBuffer | null,
  onProgress?: (progress: number) => void,
  signal?: AbortSignal,
): Promise<ExportMovieResult> => {
  const videoStream = canvas.captureStream(fps);
  let audioCtx: AudioContext | null = null;
  let audioSource: AudioBufferSourceNode | null = null;
  let hasAudio = false;

  const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];

  if (includeAudio && typeof window !== "undefined") {
    try {
      const Ctor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (Ctor) {
        const buffer =
          cachedAudioBuffer ?? (await renderMovieSoundtrackBuffer(timeline));
        audioCtx = new Ctor();
        if (audioCtx.state === "suspended") {
          await audioCtx.resume().catch(() => {});
        }
        const dest = audioCtx.createMediaStreamDestination();
        audioSource = audioCtx.createBufferSource();
        audioSource.buffer = buffer;
        audioSource.connect(dest);
        tracks.push(...dest.stream.getAudioTracks());
        hasAudio = dest.stream.getAudioTracks().length > 0;
      }
    } catch {
      // Fall back to silent recording cleanly
      if (audioCtx) {
        void audioCtx.close().catch(() => {});
        audioCtx = null;
      }
      audioSource = null;
      hasAudio = false;
    }
  }

  const stream = new MediaStream(tracks);
  const { mimeType, extension } = pickRecorderMime(hasAudio);
  const recorder = new MediaRecorder(
    stream,
    mimeType
      ? {
          mimeType,
          videoBitsPerSecond: 4_500_000,
          ...(hasAudio ? { audioBitsPerSecond: 128_000 } : {}),
        }
      : { videoBitsPerSecond: 4_500_000 },
  );

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (ev) => {
    if (ev.data && ev.data.size > 0) chunks.push(ev.data);
  };

  const stopped = new Promise<Blob>((resolve, reject) => {
    recorder.onerror = () =>
      reject(new Error("MediaRecorder failed while capturing video."));
    recorder.onstop = () => {
      resolve(new Blob(chunks, { type: mimeType || `video/${extension}` }));
    };
  });

  const cleanupAudio = () => {
    if (audioSource) {
      try {
        audioSource.stop();
      } catch {
        // ignore
      }
      audioSource = null;
    }
    if (audioCtx && audioCtx.state !== "closed") {
      void audioCtx.close().catch(() => {});
      audioCtx = null;
    }
  };

  renderMovieFrame(ctx, timeline, 0, renderOptions);
  recorder.start(250);
  if (audioSource) {
    audioSource.start(0);
  }

  const durationMs = timeline.totalDurationSec * 1000;
  const startMs = performance.now();

  try {
    await new Promise<void>((resolve, reject) => {
      let rafId = 0;

      const cleanup = () => {
        if (rafId) cancelAnimationFrame(rafId);
        signal?.removeEventListener("abort", onAbort);
      };

      const onAbort = () => {
        cleanup();
        cleanupAudio();
        if (recorder.state !== "inactive") recorder.stop();
        reject(new DOMException("Export cancelled", "AbortError"));
      };

      signal?.addEventListener("abort", onAbort, { once: true });

      const tick = () => {
        const elapsedMs = performance.now() - startMs;
        const clampedSec = Math.min(
          timeline.totalDurationSec,
          elapsedMs / 1000,
        );
        renderMovieFrame(ctx, timeline, clampedSec, renderOptions);
        onProgress?.(Math.min(1, elapsedMs / Math.max(1, durationMs)));

        if (elapsedMs >= durationMs) {
          cleanup();
          resolve();
        } else {
          rafId = requestAnimationFrame(tick);
        }
      };

      rafId = requestAnimationFrame(tick);
    });
  } catch (err) {
    cleanupAudio();
    stream.getTracks().forEach((t) => t.stop());
    throw err;
  }

  cleanupAudio();
  if (recorder.state !== "inactive") {
    recorder.stop();
  }
  const blob = await stopped;
  stream.getTracks().forEach((t) => t.stop());

  return {
    blob,
    extension,
    mimeType: mimeType || `video/${extension}`,
    method: "mediarecorder",
    hasAudio,
  };
};

export const exportProjectMovie = async (
  opts: ExportMovieOptions,
): Promise<ExportMovieResult> => {
  const fps = opts.fps ?? MOVIE_FPS;
  const includeAudio = opts.includeAudio !== false;

  // Ensure Google Fonts ("DM Sans" / "JetBrains Mono") are loaded before rendering
  if (typeof document !== "undefined" && document.fonts?.ready) {
    await document.fonts.ready;
  }

  const canvas = document.createElement("canvas");
  canvas.width = MOVIE_WIDTH;
  canvas.height = MOVIE_HEIGHT;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not initialize 2D canvas context.");
  }

  const h264Config = await probeH264Config(MOVIE_WIDTH, MOVIE_HEIGHT, fps);
  if (h264Config) {
    try {
      return await exportViaWebCodecs(
        canvas,
        ctx,
        opts.timeline,
        opts.renderOptions,
        h264Config,
        fps,
        includeAudio,
        opts.audioBuffer,
        opts.onProgress,
        opts.signal,
      );
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        throw err;
      }
      // Fall back to MediaRecorder if hardware H.264 encoder fails at runtime
      console.warn("[movie] WebCodecs failed, falling back to MediaRecorder:", err);
    }
  }

  return exportViaMediaRecorder(
    canvas,
    ctx,
    opts.timeline,
    opts.renderOptions,
    fps,
    includeAudio,
    opts.audioBuffer,
    opts.onProgress,
    opts.signal,
  );
};

export const triggerBlobDownload = (blob: Blob, filename: string): void => {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 5_000);
};
