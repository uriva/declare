import { useEffect, useMemo, useState } from "react";
import { Calendar, Clock, Sun, Sunrise, X } from "lucide-react";
import {
  buildSnoozePresets,
  formatSnoozeUntil,
  parseDateTimeLocalValue,
  toDateTimeLocalValue,
  type SnoozePresetId,
} from "../lib/snooze";

interface SnoozeIssueModalProps {
  issueNumber: number;
  issueTitle: string;
  currentSnoozedUntil?: number | null;
  onClose: () => void;
  onSnooze: (snoozedUntil: number) => Promise<void> | void;
  onUnsnooze?: () => Promise<void> | void;
}

const PRESET_ICON: Record<SnoozePresetId, typeof Clock> = {
  later_today: Clock,
  tomorrow: Sunrise,
  in_3_days: Sun,
  next_week: Calendar,
};

export const SnoozeIssueModal = ({
  issueNumber,
  issueTitle,
  currentSnoozedUntil = null,
  onClose,
  onSnooze,
  onUnsnooze,
}: SnoozeIssueModalProps) => {
  const [nowMs] = useState(() => Date.now());
  const presets = useMemo(() => buildSnoozePresets(nowMs), [nowMs]);
  const defaultCustomMs =
    currentSnoozedUntil && currentSnoozedUntil > nowMs
      ? currentSnoozedUntil
      : (presets[1]?.at ?? nowMs + 24 * 3600_000);
  const [customValue, setCustomValue] = useState(() =>
    toDateTimeLocalValue(defaultCustomMs),
  );
  const [showCustom, setShowCustom] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isCurrentlySnoozed =
    typeof currentSnoozedUntil === "number" && currentSnoozedUntil > nowMs;

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !busy) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [busy, onClose]);

  const handleSelectTime = async (snoozedUntil: number) => {
    if (busy) return;
    if (snoozedUntil <= Date.now()) {
      setError("Pick a time in the future.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSnooze(snoozedUntil);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to snooze issue");
    } finally {
      setBusy(false);
    }
  };

  const handleUnsnooze = async () => {
    if (!onUnsnooze || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onUnsnooze();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to unsnooze issue");
    } finally {
      setBusy(false);
    }
  };

  const handleCustomSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = parseDateTimeLocalValue(customValue);
    if (parsed == null || parsed <= Date.now()) {
      setError("Pick a date and time in the future.");
      return;
    }
    await handleSelectTime(parsed);
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="snooze-issue-title"
        className="animate-sheet-up sm:animate-none bg-white dark:bg-[#111111] border-t sm:border border-neutral-200 dark:border-neutral-800 rounded-t-3xl sm:rounded-2xl w-full max-w-lg sm:max-w-sm overflow-hidden shadow-xl shadow-black/15 dark:shadow-black/50 pb-[max(0.5rem,env(safe-area-inset-bottom))] sm:pb-0"
      >
        <div className="sm:hidden pt-2.5 pb-1 flex justify-center">
          <span
            aria-hidden="true"
            className="w-9 h-1 rounded-full bg-neutral-300 dark:bg-neutral-700"
          />
        </div>
        <div className="px-5 py-3 sm:py-4 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2
              id="snooze-issue-title"
              className="text-sm font-medium text-neutral-950 dark:text-white"
            >
              Snooze #{issueNumber}
            </h2>
            <p className="text-xs text-neutral-400 dark:text-neutral-400 truncate mt-0.5">
              {issueTitle}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="inline-flex items-center justify-center w-9 h-9 sm:w-auto sm:h-auto sm:p-1 -mr-1.5 sm:mr-0 rounded-full text-neutral-400 hover:text-black dark:hover:text-white active:scale-95 transition-[colors,transform] cursor-pointer disabled:opacity-40 shrink-0"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-2.5 sm:p-3 space-y-1">
          {isCurrentlySnoozed && (
            <div className="px-3 py-2.5 mb-1.5 rounded-xl bg-neutral-50 dark:bg-[#171717] border border-neutral-200/80 dark:border-neutral-800 flex items-center justify-between gap-2">
              <span className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                Snoozed until{" "}
                <span className="font-mono text-neutral-800 dark:text-neutral-200">
                  {formatSnoozeUntil(currentSnoozedUntil!, nowMs)}
                </span>
              </span>
              {onUnsnooze && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleUnsnooze()}
                  className="min-h-[36px] sm:min-h-0 px-3 sm:px-2.5 py-1.5 sm:py-1 rounded-full text-xs font-medium border border-neutral-300 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-black hover:text-white hover:border-black dark:hover:bg-white dark:hover:text-[#0a0a0a] dark:hover:border-white active:scale-95 transition-[colors,transform] cursor-pointer disabled:opacity-40 shrink-0"
                >
                  Unsnooze
                </button>
              )}
            </div>
          )}

          {presets.map((preset) => {
            const Icon = PRESET_ICON[preset.id];
            return (
              <button
                key={preset.id}
                type="button"
                disabled={busy}
                onClick={() => void handleSelectTime(preset.at)}
                className="w-full min-h-[48px] sm:min-h-0 px-3.5 sm:px-3 py-2.5 rounded-xl flex items-center justify-between gap-3 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800/80 active:bg-neutral-100 dark:active:bg-neutral-800 transition-colors cursor-pointer disabled:opacity-40"
              >
                <span className="inline-flex items-center gap-3 sm:gap-2.5 text-[15px] sm:text-sm text-neutral-900 dark:text-neutral-100">
                  <Icon className="w-[18px] h-[18px] sm:w-4 sm:h-4 text-neutral-400 dark:text-neutral-400 shrink-0" />
                  <span>{preset.label}</span>
                </span>
                <span className="text-xs font-mono text-neutral-400 dark:text-neutral-400 shrink-0">
                  {preset.timeLabel}
                </span>
              </button>
            );
          })}

          <div className="pt-1 border-t border-neutral-100 dark:border-neutral-800/80 mt-1">
            {!showCustom ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowCustom(true)}
                className="w-full min-h-[46px] sm:min-h-0 px-3.5 sm:px-3 py-2 rounded-xl flex items-center gap-3 sm:gap-2.5 text-left text-sm sm:text-xs text-neutral-500 dark:text-neutral-300 hover:text-black dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800/80 active:bg-neutral-100 dark:active:bg-neutral-800 transition-colors cursor-pointer disabled:opacity-40"
              >
                <Calendar className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" />
                <span>Pick date &amp; time…</span>
              </button>
            ) : (
              <form
                onSubmit={(e) => void handleCustomSubmit(e)}
                className="p-2 space-y-3"
              >
                <input
                  type="datetime-local"
                  value={customValue}
                  min={toDateTimeLocalValue(Date.now() + 60_000)}
                  onChange={(e) => {
                    setCustomValue(e.target.value);
                    setError(null);
                  }}
                  required
                  className="w-full text-base sm:text-xs font-mono px-3.5 sm:px-3 py-2.5 sm:py-2 bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCustom(false)}
                    disabled={busy}
                    className="min-h-[42px] sm:min-h-0 px-4 sm:px-3 py-2 sm:py-1.5 text-sm sm:text-xs text-neutral-500 dark:text-neutral-300 hover:text-black dark:hover:text-white cursor-pointer disabled:opacity-40"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={busy || !customValue}
                    className="min-h-[42px] sm:min-h-0 px-5 sm:px-3.5 py-2 sm:py-1.5 text-sm sm:text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] active:scale-95 disabled:opacity-40 transition-[opacity,transform] cursor-pointer"
                  >
                    {busy ? "Snoozing…" : "Snooze"}
                  </button>
                </div>
              </form>
            )}
          </div>

          {error && (
            <p className="px-3 pt-1 text-xs text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
