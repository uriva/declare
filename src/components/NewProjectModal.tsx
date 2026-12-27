import { useRef, useState } from "react";
import { X } from "lucide-react";
import { api, isProjectLimitError } from "../api";
import { VoiceInputButton } from "./VoiceInputButton";

interface NewProjectModalProps {
  onClose: () => void;
  onCreated: (projectId: string) => void;
  onLimitReached?: () => void;
}

export const NewProjectModal = ({
  onClose,
  onCreated,
  onLimitReached,
}: NewProjectModalProps) => {
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || loading) return;
    setLoading(true);
    setError(null);
    try {
      const res = await api.createProject({ name: name.trim() });
      onCreated(res.project.id);
    } catch (err) {
      if (isProjectLimitError(err) && onLimitReached) {
        onLimitReached();
        return;
      }
      setError(err instanceof Error ? err.message : "Creation failed");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !loading) {
          onClose();
        }
      }}
    >
      <div className="animate-sheet-up sm:animate-none bg-white dark:bg-[#111111] border-t sm:border border-neutral-200 dark:border-neutral-800 rounded-t-3xl sm:rounded-2xl w-full max-w-lg sm:max-w-sm overflow-hidden pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:pb-0">
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
          <span
            aria-hidden="true"
            className="w-9 h-1 rounded-full bg-neutral-300 dark:bg-neutral-700"
          />
        </div>
        <div className="px-5 py-3 sm:py-4 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between">
          <span className="text-sm font-medium">New project</span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="inline-flex items-center justify-center w-9 h-9 sm:w-auto sm:h-auto sm:p-1 -mr-1.5 sm:mr-0 rounded-full text-neutral-400 hover:text-black dark:hover:text-white active:scale-95 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleCreate} className="p-5 space-y-4">
          <div className="relative">
            <input
              ref={inputRef}
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Project name"
              autoFocus
              required
              className="w-full text-base sm:text-sm pl-3.5 pr-11 py-3 sm:py-2.5 bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white"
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
              className="min-h-[44px] sm:min-h-0 px-4 sm:px-3.5 py-2 sm:py-1.5 text-sm sm:text-xs text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!name.trim() || loading}
              className="min-h-[44px] sm:min-h-0 px-5 sm:px-4 py-2 sm:py-1.5 text-sm sm:text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] active:scale-95 disabled:opacity-40 transition-[opacity,transform] cursor-pointer"
            >
              {loading ? "Creating…" : "Create"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
