import type { MediaKind, ProjectMedia } from "../../src/types";
import {
  buildProjectMediaUrl,
  detectMediaMime,
  formatMediaMarkdown,
  MAX_MEDIA_BYTES,
  MEDIA_CHUNK_BYTES,
  MEDIA_MIME_TABLE,
  parseImageDimensions,
  parseMediaRef,
  sanitizeMediaAlt,
  sanitizeMediaFilename,
} from "../../src/lib/media";
import { newId, toHex } from "./crypto";

type Row = Record<string, unknown>;

export class MediaValidationError extends Error {
  readonly status: 400 | 413;

  constructor(message: string, status: 400 | 413 = 400) {
    super(message);
    this.name = "MediaValidationError";
    this.status = status;
  }
}

export const bytesToBase64 = (bytes: Uint8Array): string => {
  if (bytes.byteLength === 0) return "";
  const sliceSize = 16 * 1024;
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i += sliceSize) {
    const end = Math.min(bytes.byteLength, i + sliceSize);
    binary += String.fromCharCode(...bytes.subarray(i, end));
  }
  return btoa(binary);
};

export const base64ToBytes = (b64: string): Uint8Array => {
  if (!b64) return new Uint8Array(0);
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
};

const mimeExtFor = (mimeType: string): string =>
  MEDIA_MIME_TABLE[mimeType]?.ext ?? "bin";

const mapProjectMedia = (r: Row): ProjectMedia => {
  const id = String(r.id);
  const projectId = String(r.project_id);
  const filename = String(r.filename);
  const mimeType = String(r.mime_type);
  const mediaKind = String(r.media_kind) as MediaKind;
  const alt = r.alt == null ? null : String(r.alt);
  const url = buildProjectMediaUrl(projectId, id, mimeExtFor(mimeType));
  return {
    id,
    projectId,
    filename,
    mimeType,
    mediaKind,
    sizeBytes: Number(r.size_bytes),
    width: r.width == null ? null : Number(r.width),
    height: r.height == null ? null : Number(r.height),
    alt,
    sha256: String(r.sha256),
    createdBy: String(r.created_by),
    createdAt: Number(r.created_at),
    url,
    markdown: formatMediaMarkdown({ url, alt, filename }),
  };
};

export const saveProjectMedia = async (
  db: D1Database,
  input: {
    projectId: string;
    bytes: Uint8Array;
    filename?: string | null;
    declaredMime?: string | null;
    alt?: string | null;
    createdBy: string;
  },
): Promise<ProjectMedia> => {
  const { bytes } = input;
  if (!bytes || bytes.byteLength === 0) {
    throw new MediaValidationError("Media file is empty.", 400);
  }
  if (bytes.byteLength > MAX_MEDIA_BYTES) {
    throw new MediaValidationError(
      `Media file exceeds maximum size of ${Math.round(MAX_MEDIA_BYTES / (1024 * 1024))} MB.`,
      413,
    );
  }

  const detected = detectMediaMime(bytes, input.declaredMime, input.filename);
  if (!detected) {
    throw new MediaValidationError(
      "Unsupported or invalid media file. Supported: PNG, JPEG, WebP, GIF, AVIF, MP4, WebM, MOV, MP3, M4A, WAV, OGG, FLAC.",
      400,
    );
  }

  const filename = sanitizeMediaFilename(input.filename, detected.ext);
  const rawAlt = input.alt?.trim() ?? "";
  const alt = rawAlt ? sanitizeMediaAlt(rawAlt, filename) : null;
  const dims =
    detected.kind === "image"
      ? parseImageDimensions(bytes, detected.mimeType)
      : null;
  const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(bytes));
  const sha256 = toHex(digest);

  const id = newId("med");
  const createdAt = Date.now();
  const createdBy = input.createdBy.trim() || "owner";
  const chunkCount = Math.max(1, Math.ceil(bytes.byteLength / MEDIA_CHUNK_BYTES));

  const insertMetaStmt = db
    .prepare(
      `INSERT INTO project_media
       (id, project_id, filename, mime_type, media_kind, size_bytes, chunk_count, sha256, width, height, alt, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      id,
      input.projectId,
      filename,
      detected.mimeType,
      detected.kind,
      bytes.byteLength,
      chunkCount,
      sha256,
      dims?.width ?? null,
      dims?.height ?? null,
      alt,
      createdBy,
      createdAt,
    );

  const chunkStmts: D1PreparedStatement[] = [];
  for (let idx = 0; idx < chunkCount; idx++) {
    const start = idx * MEDIA_CHUNK_BYTES;
    const end = Math.min(bytes.byteLength, start + MEDIA_CHUNK_BYTES);
    const slice = bytes.subarray(start, end);
    const dataB64 = bytesToBase64(slice);
    chunkStmts.push(
      db
        .prepare(
          `INSERT INTO project_media_chunks
           (media_id, chunk_index, byte_offset, byte_length, data_b64)
           VALUES (?, ?, ?, ?, ?)`,
        )
        .bind(id, idx, start, slice.byteLength, dataB64),
    );
  }

  try {
    const allStmts = [insertMetaStmt, ...chunkStmts];
    const batchSize = 4;
    for (let i = 0; i < allStmts.length; i += batchSize) {
      await db.batch(allStmts.slice(i, i + batchSize));
    }
  } catch (err) {
    await db
      .prepare("DELETE FROM project_media_chunks WHERE media_id = ?")
      .bind(id)
      .run()
      .catch(() => {});
    await db
      .prepare("DELETE FROM project_media WHERE id = ?")
      .bind(id)
      .run()
      .catch(() => {});
    throw err;
  }

  const url = buildProjectMediaUrl(input.projectId, id, detected.ext);
  return {
    id,
    projectId: input.projectId,
    filename,
    mimeType: detected.mimeType,
    mediaKind: detected.kind,
    sizeBytes: bytes.byteLength,
    width: dims?.width ?? null,
    height: dims?.height ?? null,
    alt,
    sha256,
    createdBy,
    createdAt,
    url,
    markdown: formatMediaMarkdown({ url, alt, filename }),
  };
};

export const getProjectMediaMeta = async (
  db: D1Database,
  projectId: string,
  mediaRef: string,
): Promise<ProjectMedia | null> => {
  const parsed = parseMediaRef(mediaRef);
  if (!parsed) return null;
  const row = (await db
    .prepare(
      `SELECT * FROM project_media
       WHERE id = ? AND project_id = ?
       LIMIT 1`,
    )
    .bind(parsed.mediaId, projectId)
    .first()) as Row | null;
  return row ? mapProjectMedia(row) : null;
};

export const listProjectMedia = async (
  db: D1Database,
  projectId: string,
  limit = 50,
): Promise<ProjectMedia[]> => {
  const safeLimit = Number.isFinite(limit)
    ? Math.max(1, Math.min(100, Math.floor(limit)))
    : 50;
  try {
    const { results } = await db
      .prepare(
        `SELECT * FROM project_media
         WHERE project_id = ?
         ORDER BY created_at DESC
         LIMIT ?`,
      )
      .bind(projectId, safeLimit)
      .all();
    return (results as Row[]).map(mapProjectMedia);
  } catch {
    return [];
  }
};

export const deleteProjectMedia = async (
  db: D1Database,
  input: {
    projectId: string;
    mediaRef: string;
    actorEmail: string;
    isAdmin: boolean;
    isAgent: boolean;
  },
): Promise<{ deleted: true } | { deleted: false; notFound?: true; forbidden?: true }> => {
  const parsed = parseMediaRef(input.mediaRef);
  if (!parsed) return { deleted: false, notFound: true };
  const row = (await db
    .prepare(
      `SELECT * FROM project_media
       WHERE id = ? AND project_id = ?
       LIMIT 1`,
    )
    .bind(parsed.mediaId, input.projectId)
    .first()) as Row | null;
  if (!row) return { deleted: false, notFound: true };

  const existing = mapProjectMedia(row);
  const canDelete =
    input.isAdmin ||
    input.isAgent ||
    existing.createdBy.toLowerCase() === input.actorEmail.trim().toLowerCase();
  if (!canDelete) return { deleted: false, forbidden: true };

  await db
    .prepare("DELETE FROM project_media_chunks WHERE media_id = ?")
    .bind(existing.id)
    .run();
  await db
    .prepare("DELETE FROM project_media WHERE id = ? AND project_id = ?")
    .bind(existing.id, input.projectId)
    .run();
  return { deleted: true };
};

export const parseHttpByteRange = (
  rangeHeader: string,
  totalBytes: number,
): { ok: true; start: number; end: number } | { ok: false } => {
  if (!Number.isFinite(totalBytes) || totalBytes <= 0) return { ok: false };
  const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
  if (!match || (!match[1] && !match[2])) {
    return { ok: false };
  }

  let start: number;
  let end: number;
  if (!match[1]) {
    const suffix = Number.parseInt(match[2], 10);
    if (!Number.isFinite(suffix) || suffix <= 0) return { ok: false };
    start = Math.max(0, totalBytes - suffix);
    end = totalBytes - 1;
  } else {
    start = Number.parseInt(match[1], 10);
    end = match[2]
      ? Math.min(totalBytes - 1, Number.parseInt(match[2], 10))
      : totalBytes - 1;
  }

  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    start >= totalBytes ||
    start > end
  ) {
    return { ok: false };
  }

  return { ok: true, start, end };
};

export const createMediaByteStream = (
  db: D1Database,
  media: Pick<ProjectMedia, "id" | "sizeBytes">,
  start: number,
  end: number,
): ReadableStream<Uint8Array> => {
  const firstChunk = Math.floor(start / MEDIA_CHUNK_BYTES);
  const lastChunk = Math.floor(end / MEDIA_CHUNK_BYTES);
  let currentChunk = firstChunk;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (currentChunk > lastChunk) {
        controller.close();
        return;
      }
      const chunkIdx = currentChunk;
      currentChunk += 1;

      const row = (await db
        .prepare(
          `SELECT byte_offset, byte_length, data_b64
           FROM project_media_chunks
           WHERE media_id = ? AND chunk_index = ?
           LIMIT 1`,
        )
        .bind(media.id, chunkIdx)
        .first()) as Row | null;

      if (!row || typeof row.data_b64 !== "string") {
        controller.error(
          new Error(`Missing media chunk ${chunkIdx} for ${media.id}`),
        );
        return;
      }

      const chunkBytes = base64ToBytes(row.data_b64);
      const chunkStartByte =
        row.byte_offset != null
          ? Number(row.byte_offset)
          : chunkIdx * MEDIA_CHUNK_BYTES;
      const chunkEndByte = chunkStartByte + chunkBytes.byteLength - 1;

      const sliceStart = Math.max(0, start - chunkStartByte);
      const sliceEnd = Math.min(
        chunkBytes.byteLength,
        Math.min(end, chunkEndByte) - chunkStartByte + 1,
      );

      if (sliceEnd > sliceStart) {
        controller.enqueue(chunkBytes.subarray(sliceStart, sliceEnd));
      }

      if (currentChunk > lastChunk) {
        controller.close();
      }
    },
  });
};
