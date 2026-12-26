import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import {
  ChevronLeft,
  ChevronRight,
  Download,
  FileAudio,
  ImageOff,
  Maximize2,
  X,
} from "lucide-react";
import {
  classifyMediaUrlKind,
  isMeaningfulMediaCaption,
  isSafeMediaSrc,
  parseProjectMediaUrl,
  resolveLightboxKeyAction,
  sortGalleryEntries,
  stepGalleryIndex,
  type LightboxImageItem,
} from "../lib/media";

interface RegisteredGalleryEntry {
  id: string;
  src: string;
  alt?: string | null;
  order: number;
  getElement: () => HTMLElement | null;
}

interface MediaGalleryContextValue {
  register: (entry: Omit<RegisteredGalleryEntry, "order">) => () => void;
  open: (id: string) => void;
}

const MediaGalleryContext = createContext<MediaGalleryContextValue | null>(null);

export const useMediaGallery = () => useContext(MediaGalleryContext);

export const MediaGalleryProvider = ({
  resetKey,
  children,
}: {
  resetKey?: string | number;
  children: ReactNode;
}) => {
  const entriesRef = useRef<Map<string, RegisteredGalleryEntry>>(new Map());
  const nextOrderRef = useRef(0);
  const [lightbox, setLightbox] = useState<{
    items: LightboxImageItem[];
    index: number;
  } | null>(null);

  useEffect(() => {
    setLightbox(null);
  }, [resetKey]);

  const handleClose = useCallback(() => setLightbox(null), []);
  const handleStep = useCallback((delta: number) => {
    setLightbox((prev) =>
      prev
        ? {
            ...prev,
            index: stepGalleryIndex(prev.index, delta, prev.items.length),
          }
        : null,
    );
  }, []);

  const value = useMemo<MediaGalleryContextValue>(
    () => ({
      register: (entry) => {
        const existing = entriesRef.current.get(entry.id);
        const order = existing ? existing.order : nextOrderRef.current++;
        entriesRef.current.set(entry.id, { ...entry, order });
        return () => {
          entriesRef.current.delete(entry.id);
        };
      },
      open: (id) => {
        const sorted = sortGalleryEntries(
          Array.from(entriesRef.current.values()).map((entry) => ({
            id: entry.id,
            src: entry.src,
            alt: entry.alt,
            order: entry.order,
            element: entry.getElement(),
          })),
        );
        const items: LightboxImageItem[] = sorted.map(
          ({ id: itemId, src, alt }) => ({
            id: itemId,
            src,
            alt,
          }),
        );
        const index = items.findIndex((item) => item.id === id);
        if (index < 0 || items.length === 0) return;
        setLightbox({ items, index });
      },
    }),
    [],
  );

  return (
    <MediaGalleryContext.Provider value={value}>
      {children}
      {lightbox && (
        <MediaLightbox
          items={lightbox.items}
          index={lightbox.index}
          onStep={handleStep}
          onClose={handleClose}
        />
      )}
    </MediaGalleryContext.Provider>
  );
};

interface MediaLightboxProps {
  items: readonly LightboxImageItem[];
  index: number;
  onStep?: (delta: number) => void;
  onClose: () => void;
}

const buildDownloadHref = (src: string): string => {
  if (parseProjectMediaUrl(src)) {
    return src.includes("?") ? `${src}&download=1` : `${src}?download=1`;
  }
  return src;
};

export const MediaLightbox = ({
  items,
  index,
  onStep,
  onClose,
}: MediaLightboxProps) => {
  const hasMultiple = items.length > 1 && Boolean(onStep);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const action = resolveLightboxKeyAction(e, hasMultiple ? items.length : 1);
      if (!action) return;
      e.preventDefault();
      e.stopPropagation();
      if (action === "close") {
        onClose();
      } else if (action === "prev") {
        onStep?.(-1);
      } else if (action === "next") {
        onStep?.(1);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [onClose, onStep, hasMultiple, items.length]);

  if (items.length === 0) return null;

  const safeIndex = Math.max(0, Math.min(items.length - 1, index));
  const current = items[safeIndex];
  const caption = isMeaningfulMediaCaption(current.alt)
    ? current.alt?.trim()
    : null;
  const downloadHref = buildDownloadHref(current.src);

  const node = (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={
        caption ||
        (hasMultiple
          ? `Image preview (${safeIndex + 1} of ${items.length})`
          : "Image preview")
      }
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      className={`fixed inset-0 z-[70] bg-black/85 backdrop-blur-sm flex flex-col items-center justify-center p-4 ${
        hasMultiple ? "sm:px-16 sm:py-8" : "sm:p-8"
      }`}
    >
      {hasMultiple && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute top-4 left-4 px-2.5 py-1 rounded-full bg-white/10 text-white/90 font-mono text-xs tabular-nums select-none"
        >
          {safeIndex + 1} / {items.length}
        </div>
      )}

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

      {hasMultiple && (
        <>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onStep?.(-1);
            }}
            title="Previous image (←)"
            aria-label="Previous image"
            className="absolute left-3 sm:left-5 top-1/2 -translate-y-1/2 z-10 p-2.5 rounded-full bg-black/50 hover:bg-black/75 sm:bg-white/10 sm:hover:bg-white/20 text-white transition-colors cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onStep?.(1);
            }}
            title="Next image (→)"
            aria-label="Next image"
            className="absolute right-3 sm:right-5 top-1/2 -translate-y-1/2 z-10 p-2.5 rounded-full bg-black/50 hover:bg-black/75 sm:bg-white/10 sm:hover:bg-white/20 text-white transition-colors cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </>
      )}

      <img
        key={current.id}
        src={current.src}
        alt={current.alt || ""}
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
  const gallery = useContext(MediaGalleryContext);
  const instanceId = useId();
  const buttonRef = useRef<HTMLButtonElement | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);

  const cleanSrc = src && isSafeMediaSrc(src) ? src.trim() : null;
  const kind = cleanSrc ? classifyMediaUrlKind(cleanSrc, mimeType) : null;

  useEffect(() => {
    setLoadFailed(false);
  }, [cleanSrc]);

  useEffect(() => {
    if (!gallery || !cleanSrc || kind !== "image" || loadFailed) return;
    return gallery.register({
      id: instanceId,
      src: cleanSrc,
      alt,
      getElement: () => buttonRef.current,
    });
  }, [gallery, instanceId, cleanSrc, kind, alt, loadFailed]);

  if (!cleanSrc || !kind) return null;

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
            ref={buttonRef}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (gallery) {
                gallery.open(instanceId);
              } else {
                setLightboxOpen(true);
              }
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
      {!gallery && lightboxOpen && (
        <MediaLightbox
          items={[{ id: instanceId, src: cleanSrc, alt }]}
          index={0}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </>
  );
};
