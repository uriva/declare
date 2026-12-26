import type { MediaKind } from "../types";

export const MAX_MEDIA_BYTES = 20 * 1024 * 1024; // 20 MB
// 384 KB is divisible by 3, so every non-final base64 chunk has zero '=' padding
// and stays ~512 KB (< 2 MB Cloudflare D1 row limit).
export const MEDIA_CHUNK_BYTES = 384 * 1024;
export const MAX_MEDIA_FILENAME_CHARS = 120;
export const MAX_MEDIA_ALT_CHARS = 240;

export interface MediaMimeInfo {
  mimeType: string;
  kind: MediaKind;
  ext: string;
}

export const MEDIA_MIME_TABLE: Record<string, MediaMimeInfo> = {
  "image/png": { mimeType: "image/png", kind: "image", ext: "png" },
  "image/jpeg": { mimeType: "image/jpeg", kind: "image", ext: "jpg" },
  "image/webp": { mimeType: "image/webp", kind: "image", ext: "webp" },
  "image/gif": { mimeType: "image/gif", kind: "image", ext: "gif" },
  "image/avif": { mimeType: "image/avif", kind: "image", ext: "avif" },
  "video/mp4": { mimeType: "video/mp4", kind: "video", ext: "mp4" },
  "video/webm": { mimeType: "video/webm", kind: "video", ext: "webm" },
  "video/quicktime": { mimeType: "video/quicktime", kind: "video", ext: "mov" },
  "audio/mpeg": { mimeType: "audio/mpeg", kind: "audio", ext: "mp3" },
  "audio/mp4": { mimeType: "audio/mp4", kind: "audio", ext: "m4a" },
  "audio/wav": { mimeType: "audio/wav", kind: "audio", ext: "wav" },
  "audio/ogg": { mimeType: "audio/ogg", kind: "audio", ext: "ogg" },
  // Use .weba for audio/webm so URL extension classification unambiguously
  // distinguishes audio recordings from video/webm (.webm).
  "audio/webm": { mimeType: "audio/webm", kind: "audio", ext: "weba" },
  "audio/flac": { mimeType: "audio/flac", kind: "audio", ext: "flac" },
};

const MIME_ALIASES: Record<string, string> = {
  "image/jpg": "image/jpeg",
  "image/pjpeg": "image/jpeg",
  "audio/mp3": "audio/mpeg",
  "audio/x-mpeg": "audio/mpeg",
  "audio/x-m4a": "audio/mp4",
  "audio/m4a": "audio/mp4",
  "audio/x-wav": "audio/wav",
  "audio/wave": "audio/wav",
  "audio/vnd.wave": "audio/wav",
  "audio/x-flac": "audio/flac",
  "application/ogg": "audio/ogg",
};

const EXT_TO_MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
  avif: "image/avif",
  mp4: "video/mp4",
  m4v: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
  oga: "audio/ogg",
  weba: "audio/webm",
  flac: "audio/flac",
};

export const ACCEPT_MEDIA_ATTR = [
  ...Object.keys(MEDIA_MIME_TABLE),
  ".m4a",
  ".weba",
  ".mov",
  ".flac",
].join(",");

export const normalizeDeclaredMime = (raw?: string | null): string | null => {
  if (!raw) return null;
  const base = raw.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!base) return null;
  return MIME_ALIASES[base] ?? base;
};

export const getExtensionFromFilename = (
  filename?: string | null,
): string | null => {
  if (!filename) return null;
  const base = filename.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return null;
  return base.slice(dot + 1).toLowerCase();
};

export const isSupportedMediaFileHint = (file: {
  type?: string | null;
  name?: string | null;
}): boolean => {
  const norm = normalizeDeclaredMime(file.type);
  if (norm && norm in MEDIA_MIME_TABLE) return true;
  const ext = getExtensionFromFilename(file.name);
  return Boolean(ext && ext in EXT_TO_MIME);
};

const asciiSlice = (bytes: Uint8Array, start: number, end: number): string => {
  if (start < 0 || end > bytes.length || start >= end) return "";
  let out = "";
  for (let i = start; i < end; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
};

const looksLikeTextOrMarkup = (bytes: Uint8Array): boolean => {
  const sampleLen = Math.min(bytes.length, 512);
  if (sampleLen === 0) return false;
  let head = asciiSlice(bytes, 0, sampleLen).trimStart().toLowerCase();
  if (head.startsWith("\uFEFF")) head = head.slice(1).trimStart();
  if (
    head.startsWith("<!doctype") ||
    head.startsWith("<html") ||
    head.startsWith("<svg") ||
    head.startsWith("<?xml") ||
    head.startsWith("<script")
  ) {
    return true;
  }
  return false;
};

export const detectMediaMime = (
  bytes: Uint8Array,
  declaredMime?: string | null,
  filename?: string | null,
): MediaMimeInfo | null => {
  if (!bytes || bytes.byteLength === 0) return null;
  if (looksLikeTextOrMarkup(bytes)) return null;

  const normDeclared = normalizeDeclaredMime(declaredMime);
  const ext = getExtensionFromFilename(filename);

  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return MEDIA_MIME_TABLE["image/png"];
  }

  // JPEG: FF D8 FF
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff
  ) {
    return MEDIA_MIME_TABLE["image/jpeg"];
  }

  // GIF: GIF87a / GIF89a
  if (bytes.length >= 6) {
    const hdr = asciiSlice(bytes, 0, 6);
    if (hdr === "GIF87a" || hdr === "GIF89a") {
      return MEDIA_MIME_TABLE["image/gif"];
    }
  }

  // RIFF container: WEBP or WAVE
  if (bytes.length >= 12 && asciiSlice(bytes, 0, 4) === "RIFF") {
    const sub = asciiSlice(bytes, 8, 12);
    if (sub === "WEBP") return MEDIA_MIME_TABLE["image/webp"];
    if (sub === "WAVE") return MEDIA_MIME_TABLE["audio/wav"];
  }

  // Ogg: OggS
  if (bytes.length >= 4 && asciiSlice(bytes, 0, 4) === "OggS") {
    return MEDIA_MIME_TABLE["audio/ogg"];
  }

  // FLAC: fLaC
  if (bytes.length >= 4 && asciiSlice(bytes, 0, 4) === "fLaC") {
    return MEDIA_MIME_TABLE["audio/flac"];
  }

  // EBML (WebM / Matroska): 1A 45 DF A3
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x1a &&
    bytes[1] === 0x45 &&
    bytes[2] === 0xdf &&
    bytes[3] === 0xa3
  ) {
    if (normDeclared === "audio/webm" || ext === "weba") {
      return MEDIA_MIME_TABLE["audio/webm"];
    }
    return MEDIA_MIME_TABLE["video/webm"];
  }

  // ISO BMFF (ftyp box at offset 4): AVIF, MOV, M4A, MP4
  if (bytes.length >= 12 && asciiSlice(bytes, 4, 8) === "ftyp") {
    const brand = asciiSlice(bytes, 8, 12);
    if (brand === "avif" || brand === "avis") {
      return MEDIA_MIME_TABLE["image/avif"];
    }
    if (brand === "qt  ") {
      return MEDIA_MIME_TABLE["video/quicktime"];
    }
    if (
      brand === "M4A " ||
      brand === "M4B " ||
      normDeclared === "audio/mp4" ||
      ext === "m4a"
    ) {
      return MEDIA_MIME_TABLE["audio/mp4"];
    }
    return MEDIA_MIME_TABLE["video/mp4"];
  }

  // MP3: ID3 tag or MPEG audio frame sync (FF Ex / FF Fx) with audio/mpeg or .mp3 hint
  if (bytes.length >= 3 && asciiSlice(bytes, 0, 3) === "ID3") {
    return MEDIA_MIME_TABLE["audio/mpeg"];
  }
  if (
    bytes.length >= 2 &&
    bytes[0] === 0xff &&
    (bytes[1] & 0xe0) === 0xe0 &&
    (normDeclared === "audio/mpeg" || ext === "mp3")
  ) {
    return MEDIA_MIME_TABLE["audio/mpeg"];
  }

  return null;
};

const readUint16BE = (b: Uint8Array, i: number): number =>
  (b[i] << 8) | b[i + 1];

const readUint16LE = (b: Uint8Array, i: number): number =>
  b[i] | (b[i + 1] << 8);

const readUint32BE = (b: Uint8Array, i: number): number =>
  ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;

export const parseImageDimensions = (
  bytes: Uint8Array,
  mimeType: string,
): { width: number; height: number } | null => {
  if (!bytes || bytes.length < 10) return null;

  if (mimeType === "image/png" && bytes.length >= 24) {
    if (asciiSlice(bytes, 12, 16) !== "IHDR") return null;
    const width = readUint32BE(bytes, 16);
    const height = readUint32BE(bytes, 20);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (mimeType === "image/gif" && bytes.length >= 10) {
    const width = readUint16LE(bytes, 6);
    const height = readUint16LE(bytes, 8);
    return width > 0 && height > 0 ? { width, height } : null;
  }

  if (mimeType === "image/webp" && bytes.length >= 30) {
    const chunk = asciiSlice(bytes, 12, 16);
    if (chunk === "VP8X" && bytes.length >= 30) {
      const width =
        1 + (bytes[24] | (bytes[25] << 8) | (bytes[26] << 16));
      const height =
        1 + (bytes[27] | (bytes[28] << 8) | (bytes[29] << 16));
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (chunk === "VP8L" && bytes.length >= 25 && bytes[20] === 0x2f) {
      const bits =
        bytes[21] |
        (bytes[22] << 8) |
        (bytes[23] << 16) |
        (bytes[24] << 24);
      const width = (bits & 0x3fff) + 1;
      const height = ((bits >> 14) & 0x3fff) + 1;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    if (
      chunk === "VP8 " &&
      bytes.length >= 30 &&
      bytes[23] === 0x9d &&
      bytes[24] === 0x01 &&
      bytes[25] === 0x2a
    ) {
      const width = readUint16LE(bytes, 26) & 0x3fff;
      const height = readUint16LE(bytes, 28) & 0x3fff;
      return width > 0 && height > 0 ? { width, height } : null;
    }
    return null;
  }

  if (mimeType === "image/jpeg") {
    let i = 2;
    while (i + 3 < bytes.length) {
      if (bytes[i] !== 0xff) {
        i += 1;
        continue;
      }
      while (i < bytes.length && bytes[i] === 0xff) i += 1;
      if (i >= bytes.length) break;
      const marker = bytes[i];
      i += 1;
      if (marker === 0xd8 || marker === 0xd9 || marker === 0x01) continue;
      if (marker >= 0xd0 && marker <= 0xd7) continue;
      if (i + 1 >= bytes.length) break;
      const segLen = readUint16BE(bytes, i);
      if (segLen < 2 || i + segLen > bytes.length) break;
      if (
        (marker >= 0xc0 && marker <= 0xc3) ||
        (marker >= 0xc5 && marker <= 0xc7) ||
        (marker >= 0xc9 && marker <= 0xcb) ||
        (marker >= 0xcd && marker <= 0xcf)
      ) {
        if (i + 6 < bytes.length) {
          const height = readUint16BE(bytes, i + 3);
          const width = readUint16BE(bytes, i + 5);
          if (width > 0 && height > 0) return { width, height };
        }
        return null;
      }
      i += segLen;
    }
    return null;
  }

  return null;
};

const MEDIA_ID_RE = /^med_[A-Za-z0-9_-]{6,64}$/;

export const parseMediaRef = (
  rawRef: string,
): { mediaId: string; ext: string | null } | null => {
  const trimmed = rawRef.trim();
  if (!trimmed) return null;
  const match = /^([^./]+)(?:\.([A-Za-z0-9]{1,8}))?$/.exec(trimmed);
  if (!match) return null;
  const mediaId = match[1];
  if (!MEDIA_ID_RE.test(mediaId)) return null;
  return {
    mediaId,
    ext: match[2] ? match[2].toLowerCase() : null,
  };
};

export const buildProjectMediaUrl = (
  projectId: string,
  mediaId: string,
  ext: string,
): string =>
  `/api/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(mediaId)}.${ext.replace(/^\.+/, "")}`;

const DECLARE_MEDIA_PATH_RE =
  /^\/api\/projects\/([^/]+)\/media\/([^/?#]+)$/;

export const parseProjectMediaUrl = (
  raw: string,
): { projectId: string; mediaId: string; ext: string | null } | null => {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  let pathname = trimmed;
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      pathname = new URL(trimmed).pathname;
    } catch {
      return null;
    }
  } else if (!pathname.startsWith("/")) {
    return null;
  }
  const cleanPath = pathname.split(/[?#]/)[0] ?? "";
  const m = DECLARE_MEDIA_PATH_RE.exec(cleanPath);
  if (!m) return null;
  let projectId: string;
  let rawRef: string;
  try {
    projectId = decodeURIComponent(m[1]);
    rawRef = decodeURIComponent(m[2]);
  } catch {
    return null;
  }
  const parsed = parseMediaRef(rawRef);
  if (!parsed) return null;
  return { projectId, mediaId: parsed.mediaId, ext: parsed.ext };
};

export const sanitizeMediaFilename = (
  raw?: string | null,
  fallbackExt = "bin",
): string => {
  const base = (raw ?? "")
    .split(/[\\/]/)
    .pop()
    ?.replace(/[\r\n\t\0"<>|:*?]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!base) {
    return `media.${fallbackExt}`;
  }
  if (base.length <= MAX_MEDIA_FILENAME_CHARS) return base;
  const dot = base.lastIndexOf(".");
  if (dot > 0 && dot > base.length - 12) {
    const ext = base.slice(dot);
    return `${base.slice(0, MAX_MEDIA_FILENAME_CHARS - ext.length)}${ext}`;
  }
  return base.slice(0, MAX_MEDIA_FILENAME_CHARS);
};

export const sanitizeMediaAlt = (
  raw?: string | null,
  fallbackFilename?: string | null,
): string => {
  const source = (raw ?? "").trim() || (fallbackFilename ?? "").trim() || "media";
  return source
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\[/g, "(")
    .replace(/\]/g, ")")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_MEDIA_ALT_CHARS);
};

export const formatMediaMarkdown = (input: {
  url: string;
  alt?: string | null;
  filename?: string | null;
}): string => {
  const alt = sanitizeMediaAlt(input.alt, input.filename);
  return `![${alt}](${input.url.trim()})`;
};

const VIDEO_EXTS = new Set(["mp4", "webm", "mov", "m4v"]);
const AUDIO_EXTS = new Set(["mp3", "wav", "ogg", "oga", "m4a", "aac", "flac", "weba"]);

export const classifyMediaUrlKind = (
  src: string,
  explicitMime?: string | null,
): MediaKind => {
  const normMime = normalizeDeclaredMime(explicitMime);
  if (normMime) {
    if (normMime.startsWith("video/")) return "video";
    if (normMime.startsWith("audio/")) return "audio";
    if (normMime.startsWith("image/")) return "image";
  }
  const clean = src.trim().split(/[?#]/)[0] ?? "";
  const dot = clean.lastIndexOf(".");
  if (dot >= 0 && dot < clean.length - 1) {
    const ext = clean.slice(dot + 1).toLowerCase();
    if (VIDEO_EXTS.has(ext)) return "video";
    if (AUDIO_EXTS.has(ext)) return "audio";
  }
  return "image";
};

export const isSafeMediaSrc = (src?: string | null): boolean => {
  if (!src) return false;
  const trimmed = src.trim();
  if (!trimmed || /[\s\0]/.test(trimmed)) return false;
  if (/^https?:\/\//i.test(trimmed)) return true;
  if (parseProjectMediaUrl(trimmed)) return true;
  return false;
};

const GENERIC_ALT_RE =
  /^(?:image|pasted[-_\s]?image|clipboard|screenshot|screen[-_\s]?shot|photo|video|audio|recording|media|untitled|blob)(?:\.[a-z0-9]{1,8})?$/i;

export const isMeaningfulMediaCaption = (alt?: string | null): boolean => {
  const trimmed = (alt ?? "").trim();
  if (!trimmed) return false;
  if (GENERIC_ALT_RE.test(trimmed)) return false;
  if (/^med_[A-Za-z0-9_-]+(?:\.[a-z0-9]{1,8})?$/i.test(trimmed)) return false;
  return true;
};

export interface ExtractedDeclareMediaRef {
  fullMatch: string;
  alt: string;
  url: string;
  projectId: string;
  mediaId: string;
  kind: MediaKind;
}

const MARKDOWN_IMAGE_RE = /!\[([^\]\n]*)\]\(([^)\s]+)\)/g;

export const extractDeclareMediaRefsFromMarkdown = (
  markdown: string,
): ExtractedDeclareMediaRef[] => {
  if (!markdown || !markdown.includes("![")) return [];
  const results: ExtractedDeclareMediaRef[] = [];
  MARKDOWN_IMAGE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = MARKDOWN_IMAGE_RE.exec(markdown)) !== null) {
    const alt = m[1].trim();
    const url = m[2].trim();
    const parsed = parseProjectMediaUrl(url);
    if (!parsed) continue;
    results.push({
      fullMatch: m[0],
      alt,
      url,
      projectId: parsed.projectId,
      mediaId: parsed.mediaId,
      kind: classifyMediaUrlKind(url),
    });
  }
  return results;
};

export const insertMarkdownAtCursor = (
  current: string,
  snippet: string,
  selStart?: number | null,
  selEnd?: number | null,
): { value: string; caret: number } => {
  const start =
    typeof selStart === "number" && Number.isFinite(selStart)
      ? Math.max(0, Math.min(current.length, selStart))
      : current.length;
  const end =
    typeof selEnd === "number" && Number.isFinite(selEnd)
      ? Math.max(start, Math.min(current.length, selEnd))
      : start;

  const before = current.slice(0, start);
  const after = current.slice(end);
  const needLeadNewline = before.length > 0 && !before.endsWith("\n");
  const needTrailNewline = after.length > 0 && !after.startsWith("\n");

  const lead = needLeadNewline ? "\n" : "";
  const trail = needTrailNewline ? "\n" : "";
  const value = `${before}${lead}${snippet}${trail}${after}`;
  const caret = before.length + lead.length + snippet.length;
  return { value, caret };
};

export const replaceFirstExact = (
  current: string,
  target: string,
  replacement: string,
): string => {
  const idx = current.indexOf(target);
  if (idx < 0) return current;
  let next = current.slice(0, idx) + replacement + current.slice(idx + target.length);
  if (!replacement) {
    next = next.replace(/\n{3,}/g, "\n\n").replace(/^\n+/, "");
  }
  return next;
};

export const extractMediaFilesFromDataTransfer = (
  dt: Pick<DataTransfer, "files" | "items"> | null | undefined,
): File[] => {
  if (!dt) return [];
  const files: File[] = [];
  const seen = new Set<string>();

  const pushFile = (file: File | null | undefined) => {
    if (!file) return;
    if (!isSupportedMediaFileHint(file)) return;
    let normalized = file;
    if (!file.name || file.name === "image.png" || file.name === "blob") {
      const mime = normalizeDeclaredMime(file.type);
      const ext = mime && mime in MEDIA_MIME_TABLE ? MEDIA_MIME_TABLE[mime].ext : "png";
      const kind = mime && mime in MEDIA_MIME_TABLE ? MEDIA_MIME_TABLE[mime].kind : "image";
      const fallbackName = `pasted-${kind}.${ext}`;
      if (!file.name || file.name === "blob") {
        try {
          normalized = new File([file], fallbackName, {
            type: file.type || mime || "image/png",
          });
        } catch {
          normalized = file;
        }
      }
    }
    const sig = `${normalized.name}:${normalized.size}:${normalized.type}`;
    if (seen.has(sig)) return;
    seen.add(sig);
    files.push(normalized);
  };

  if (dt.items && dt.items.length > 0) {
    for (let i = 0; i < dt.items.length; i++) {
      const item = dt.items[i];
      if (item.kind === "file") {
        pushFile(item.getAsFile());
      }
    }
  }
  if (files.length === 0 && dt.files && dt.files.length > 0) {
    for (let i = 0; i < dt.files.length; i++) {
      pushFile(dt.files[i]);
    }
  }
  return files;
};

export interface LightboxImageItem {
  id: string;
  src: string;
  alt?: string | null;
}

export const stepGalleryIndex = (
  currentIndex: number,
  delta: number,
  length: number,
): number => {
  if (length <= 0) return -1;
  const base =
    Number.isInteger(currentIndex) && currentIndex >= 0 && currentIndex < length
      ? currentIndex
      : 0;
  return (((base + delta) % length) + length) % length;
};

export const sortGalleryEntries = <
  E extends { compareDocumentPosition(other: E): number },
  T extends { id: string; order: number; element?: E | null },
>(
  entries: readonly T[],
): T[] => {
  return [...entries].sort((a, b) => {
    const elA = a.element;
    const elB = b.element;
    if (
      elA &&
      elB &&
      elA !== elB &&
      typeof elA.compareDocumentPosition === "function"
    ) {
      const pos = elA.compareDocumentPosition(elB);
      // Ignore DOCUMENT_POSITION_DISCONNECTED (1); otherwise FOLLOWING (4) / PRECEDING (2).
      if (!(pos & 1)) {
        if (pos & 4) return -1;
        if (pos & 2) return 1;
      }
    }
    return a.order - b.order;
  });
};

export const resolveLightboxKeyAction = (
  event: {
    key: string;
    metaKey?: boolean;
    ctrlKey?: boolean;
    altKey?: boolean;
  },
  itemCount: number,
): "close" | "prev" | "next" | null => {
  if (event.key === "Escape") return "close";
  if (itemCount <= 1 || event.metaKey || event.ctrlKey || event.altKey) {
    return null;
  }
  if (event.key === "ArrowLeft") return "prev";
  if (event.key === "ArrowRight") return "next";
  return null;
};
