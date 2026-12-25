import { useEffect, useRef } from "react";
import { Search, X } from "lucide-react";
import { VoiceInputButton } from "./VoiceInputButton";

interface ToolbarSearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  enableSlashShortcut?: boolean;
  className?: string;
}

export const ToolbarSearchInput = ({
  value,
  onChange,
  placeholder = "Search… (/)",
  ariaLabel = "Search",
  enableSlashShortcut = true,
  className = "",
}: ToolbarSearchInputProps) => {
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!enableSlashShortcut) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (
        tag === "INPUT" ||
        tag === "TEXTAREA" ||
        tag === "SELECT" ||
        target?.isContentEditable
      ) {
        return;
      }
      e.preventDefault();
      inputRef.current?.focus();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [enableSlashShortcut]);

  return (
    <div className={`relative min-w-0 ${className}`.trim()}>
      <Search className="w-4 h-4 sm:w-3.5 sm:h-3.5 text-neutral-400 dark:text-neutral-500 absolute left-3.5 sm:left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        ref={inputRef}
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            onChange("");
            inputRef.current?.blur();
          }
        }}
        placeholder={placeholder}
        aria-label={ariaLabel}
        className={`w-full sm:w-48 sm:focus:w-60 transition-all pl-9 sm:pl-8 ${value ? "pr-16 sm:pr-12" : "pr-9 sm:pr-7"} py-2 sm:py-1 text-base sm:text-xs bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-full text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:outline-none focus:border-neutral-500 dark:focus:border-neutral-500`}
      />
      <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
        {value && (
          <button
            type="button"
            onClick={() => onChange("")}
            aria-label="Clear search"
            className="p-1.5 sm:p-0.5 text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5 sm:w-3 sm:h-3" />
          </button>
        )}
        <VoiceInputButton
          value={value}
          onChange={onChange}
          inputRef={inputRef}
          size="xs"
          ariaLabel={`Dictate ${ariaLabel.toLowerCase()}`}
        />
      </div>
    </div>
  );
};
