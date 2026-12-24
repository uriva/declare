import { memo, useRef } from "react";
import { Loader2, Paperclip } from "lucide-react";
import { ACCEPT_MEDIA_ATTR } from "../lib/media";

interface MediaAttachButtonProps {
  onFilesSelected: (files: File[]) => void;
  disabled?: boolean;
  uploading?: boolean;
  size?: "xs" | "sm";
  ariaLabel?: string;
  className?: string;
}

export const MediaAttachButton = memo(({
  onFilesSelected,
  disabled = false,
  uploading = false,
  size = "sm",
  ariaLabel = "Attach image, video, or audio",
  className = "",
}: MediaAttachButtonProps) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const iconClass = size === "xs" ? "w-3 h-3" : "w-3.5 h-3.5";
  const padClass = size === "xs" ? "p-1" : "p-1.5";

  return (
    <>
      <input
        ref={inputRef}
        type="file"
        accept={ACCEPT_MEDIA_ATTR}
        multiple
        className="hidden"
        onChange={(e) => {
          const list = e.target.files ? Array.from(e.target.files) : [];
          e.target.value = "";
          if (list.length > 0) {
            onFilesSelected(list);
          }
        }}
      />
      <button
        type="button"
        onMouseDown={(e) => {
          // Keep focus & caret selection inside the target text field
          e.preventDefault();
        }}
        onClick={() => inputRef.current?.click()}
        disabled={disabled}
        aria-label={uploading ? "Uploading media…" : ariaLabel}
        title={uploading ? "Uploading media…" : ariaLabel}
        className={`inline-flex items-center justify-center rounded-full transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed text-neutral-400 hover:text-black dark:text-neutral-500 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800/80 ${padClass} ${className}`.trim()}
      >
        {uploading ? (
          <Loader2 className={`${iconClass} animate-spin`} />
        ) : (
          <Paperclip className={iconClass} />
        )}
      </button>
    </>
  );
});
MediaAttachButton.displayName = "MediaAttachButton";
