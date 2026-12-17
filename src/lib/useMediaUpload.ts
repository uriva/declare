import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api";
import type { ProjectMedia } from "../types";
import { isSupportedMediaFileHint, MAX_MEDIA_BYTES } from "./media";

export interface UseMediaUploadOptions {
  projectId?: string | null;
  onUploaded?: (media: ProjectMedia, file: File) => void;
  onBeforeUpload?: (file: File) => void;
  onFailed?: (file: File, err: Error) => void;
}

export const useMediaUpload = ({
  projectId,
  onUploaded,
  onBeforeUpload,
  onFailed,
}: UseMediaUploadOptions) => {
  const [uploadingCount, setUploadingCount] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  const projectIdRef = useRef(projectId);
  const onUploadedRef = useRef(onUploaded);
  const onBeforeUploadRef = useRef(onBeforeUpload);
  const onFailedRef = useRef(onFailed);

  projectIdRef.current = projectId;
  onUploadedRef.current = onUploaded;
  onBeforeUploadRef.current = onBeforeUpload;
  onFailedRef.current = onFailed;

  const clearUploadError = useCallback(() => {
    setUploadError(null);
  }, []);

  useEffect(() => {
    setUploadError(null);
    setIsDraggingOver(false);
  }, [projectId]);

  const uploadFiles = useCallback(async (files: File[]) => {
    const targetProjectId = projectIdRef.current;
    if (!targetProjectId || files.length === 0) return;

    setUploadError(null);

    for (const file of files) {
      if (!isSupportedMediaFileHint(file)) {
        setUploadError(
          `Unsupported file "${file.name || "attachment"}". Use PNG, JPEG, WebP, GIF, AVIF, MP4, WebM, MOV, MP3, M4A, WAV, OGG, or FLAC.`,
        );
        continue;
      }
      if (file.size === 0) {
        setUploadError(`File "${file.name || "attachment"}" is empty.`);
        continue;
      }
      if (file.size > MAX_MEDIA_BYTES) {
        const limitMb = Math.round(MAX_MEDIA_BYTES / (1024 * 1024));
        setUploadError(
          `"${file.name || "File"}" exceeds the ${limitMb} MB limit.`,
        );
        continue;
      }

      onBeforeUploadRef.current?.(file);
      setUploadingCount((c) => c + 1);
      try {
        const { media } = await api.uploadMedia(targetProjectId, file, {
          filename: file.name || undefined,
        });
        onUploadedRef.current?.(media, file);
      } catch (err) {
        const error =
          err instanceof Error ? err : new Error("Could not upload media.");
        setUploadError(error.message);
        onFailedRef.current?.(file, error);
      } finally {
        setUploadingCount((c) => Math.max(0, c - 1));
      }
    }
  }, []);

  return {
    uploadingCount,
    isUploading: uploadingCount > 0,
    uploadError,
    clearUploadError,
    isDraggingOver,
    setIsDraggingOver,
    uploadFiles,
  };
};
