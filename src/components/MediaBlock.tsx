import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Download, FileAudio, ImageOff, Maximize2, X } from "lucide-react";
import {
  classifyMediaUrlKind,
  isMeaningfulMediaCaption,
  isSafeMediaSrc,
  parseProjectMediaUrl,
} from "../lib/media";

interface MediaLightboxProps {
  src: string;
  alt?: string | null;
  onClose: () => void;
}

const buildDownloadHref = (src: string): string => {
  if (parseProjectMediaUrl(src)) {
    return src.includes("?") ? `${src}&download=1` : `${src}?download=1`;
  }
  return src;
};

export const MediaLightbox = ({ src, alt, onClose }: MediaLightboxProps) => {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose]);

  const caption = isMeaningfulMediaCaption(alt) ? alt?.trim() : null;
  const downloadHref = buildDownloadHref(src);

  const node = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={caption || "Image preview"}
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      className="fixed inset-0 z-[70] bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center p-4 sm:p-8"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="absolute top-4 right-4 flex items-center gap-2"
      >
        <a
          href={downloadHref}
          download
          target="_blank"
          rel="noreferrer"
          title="Download"
          aria-label="Download"
          className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors"
        >
          <Download className="w-4 h-4" />
        </a>
        <button
          type="button"
          onClick={onClose}
          title="Close preview (Esc)"
          aria-label="Close preview"
          className="p-2 rounded-full bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      <img
        src={src}
        alt={alt || ""}
        onClick={(e) => e.stopPropagation()}
        className="max-w-full max-h-[84vh] object-contain rounded-xl shadow-2xl select-none"
      />

      {caption && (
        <p
          dir="auto"
          onClick={(e) => e.stopPropagation()}
          className="mt-3 max-w-2xl text-center text-sm text-neutral-200 leading-relaxed"
        >
          {caption}
        </p>
      )}
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(node, document.body);
};

export interface MediaBlockProps {
  src?: string | null;
  alt?: string | null;
  mimeType?: string | null;
  variant?: "doc" | "compact" | "highlight";
  inline?: boolean;
}

export const MediaBlock = ({
  src,
  alt,
  mimeType,
  variant = "compact",
  inline = false,
}: MediaBlockProps) => {
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  if (!src || !isSafeMediaSrc(src)) return null;

  const cleanSrc = src.trim();
  const kind = classifyMediaUrlKind(cleanSrc, mimeType);
  const caption = isMeaningfulMediaCaption(alt) ? alt?.trim() ?? null : null;
  const Wrapper = inline ? "span" : "div";

  const maxImgHeightClass =
    variant === "doc"
      ? "max-h-[520px]"
      : variant === "highlight"
        ? "max-h-[260px]"
        : "max-h-[380px]";
  const maxVideoHeightClass =
    variant === "doc"
      ? "max-h-[520px]"
      : variant === "highlight"
        ? "max-h-[280px]"
        : "max-h-[400px]";

  if (kind === "video") {
    return (
      <Wrapper
        onClick={(e) => e.stopPropagation()}
        className="block my-2 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#111111] overflow-hidden"
      >
        <video
          controls
          playsInline
          preload="metadata"
          src={cleanSrc}
          className={`block w-full ${maxVideoHeightClass} bg-black`}
        />
        {(caption || parseProjectMediaUrl(cleanSrc)) && (
          <span className="flex items-center justify-between gap-3 px-3 py-1.5 text-xs text-neutral-500 dark:text-neutral-400 border-t border-neutral-200/70 dark:border-neutral-800/80">
            <span dir="auto" className="truncate min-w-0">
              {caption || "Video attachment"}
            </span>
            <a
              href={buildDownloadHref(cleanSrc)}
              download
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1 shrink-0 font-mono text-[11px] hover:text-black dark:hover:text-white transition-colors"
            >
              <Download className="w-3 h-3" />
              Save
            </a>
          </span>
        )}
      </Wrapper>
    );
  }

  if (kind === "audio") {
    return (
      <Wrapper
        onClick={(e) => e.stopPropagation()}
        className="block my-2 p-3 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#111111] space-y-2"
      >
        <span className="flex items-center justify-between gap-2 text-xs text-neutral-600 dark:text-neutral-300">
          <span className="inline-flex items-center gap-1.5 min-w-0">
            <FileAudio className="w-3.5 h-3.5 shrink-0 text-neutral-400" />
            <span dir="auto" className="truncate font-medium">
              {caption || "Audio attachment"}
            </span>
          </span>
          <a
            href={buildDownloadHref(cleanSrc)}
            download
            target="_blank"
            rel="noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1 shrink-0 font-mono text-[11px] text-neutral-400 hover:text-black dark:hover:text-white transition-colors"
          >
            <Download className="w-3 h-3" />
            Save
          </a>
        </span>
        <audio
          controls
          preload="metadata"
          src={cleanSrc}
          className="block w-full h-9"
        />
      </Wrapper>
    );
  }

  return (
    <>
      <Wrapper
        className={`${inline ? "block my-2" : "block"} rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#111111] overflow-hidden`}
      >
        {loadFailed ? (
          <span className="flex items-center gap-2 px-3.5 py-3 text-xs text-neutral-500 dark:text-neutral-400">
            <ImageOff className="w-4 h-4 shrink-0" />
            <span className="truncate">
              {caption || "Image could not be loaded."}
            </span>
          </span>
        ) : (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setLightboxOpen(true);
            }}
            title="View full size"
            className="group relative block w-full text-left cursor-zoom-in focus:outline-none"
          >
            <img
              src={cleanSrc}
              alt={alt || ""}
              loading="lazy"
              onError={() => setLoadFailed(true)}
              className={`block w-full ${maxImgHeightClass} object-contain mx-auto`}
            />
            <span
              aria-hidden="true"
              className="absolute top-2.5 right-2.5 p-1.5 rounded-full bg-black/55 text-white opacity-0 group-hover:opacity-100 transition-opacity"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </span>
          </button>
        )}
        {caption && !loadFailed && (
          <span
            dir="auto"
            className="block px-3 py-1.5 text-xs text-neutral-500 dark:text-neutral-400 border-t border-neutral-200/70 dark:border-neutral-800/80 text-start"
          >
            {caption}
          </span>
        )}
      </Wrapper>
      {lightboxOpen && (
        <MediaLightbox
          src={cleanSrc}
          alt={alt}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </>
  );
};
