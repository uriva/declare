import { useEffect, useRef, useState } from "react";
import { X } from "lucide-react";
import { VoiceInputButton } from "./VoiceInputButton";

interface RenameProjectModalProps {
  currentName: string;
  onClose: () => void;
  onRename: (nextName: string) => Promise<void>;
}

export const RenameProjectModal = ({
  currentName,
  onClose,
  onRename,
}: RenameProjectModalProps) => {
  const [name, setName] = useState(currentName);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.focus();
    el.select();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !loading) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [loading, onClose]);

  const trimmed = name.replace(/\s+/g, " ").trim();
  const isUnchanged = trimmed === currentName.trim();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmed || isUnchanged || loading) return;
    setLoading(true);
    setError(null);
    try {
      await onRename(trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Rename failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !loading) {
          onClose();
        }
      }}
    >
      <div className="bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 rounded-2xl w-full max-w-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between">
          <span className="text-sm font-medium">Rename project</span>
          <button
            type="button"
            onClick={onClose}
            disabled={loading}
            className="p-1 text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer disabled:opacity-40"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div className="relative">
            <input
              ref={inputRef}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Project name"
              maxLength={120}
              required
              className="w-full text-sm pl-3.5 pr-10 py-2.5 bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white"
            />
            <VoiceInputButton
              value={name}
              onChange={setName}
              inputRef={inputRef}
              disabled={loading}
              ariaLabel="Dictate project name"
              className="absolute right-2 top-1/2 -translate-y-1/2"
            />
          </div>

          {error && (
            <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
          )}

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={onClose}
              disabled={loading}
              className="px-3.5 py-1.5 text-xs text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!trimmed || isUnchanged || loading}
              className="px-4 py-1.5 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] disabled:opacity-40 cursor-pointer"
            >
              {loading ? "Renaming…" : "Rename"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
