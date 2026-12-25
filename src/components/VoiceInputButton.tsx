import { useCallback, useEffect, useRef, useState } from "react";
import { Mic, MicOff, Square } from "lucide-react";
import {
  claimActiveSpeechSession,
  createSpeechDictationSession,
  getSpeechRecognitionConstructor,
  isSpeechRecognitionSupported,
  releaseActiveSpeechSession,
  shouldUseContinuousRecognition,
  type SpeechDictationSession,
} from "../lib/speechInput";

interface VoiceInputButtonProps {
  value: string;
  onChange: (nextValue: string) => void;
  inputRef?: React.RefObject<HTMLInputElement | HTMLTextAreaElement | null>;
  disabled?: boolean;
  size?: "xs" | "sm" | "md";
  ariaLabel?: string;
  className?: string;
}

export const VoiceInputButton = ({
  value,
  onChange,
  inputRef,
  disabled = false,
  size = "sm",
  ariaLabel = "Dictate",
  className = "",
}: VoiceInputButtonProps) => {
  const supported = isSpeechRecognitionSupported();
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sessionRef = useRef<SpeechDictationSession | null>(null);
  const knownValuesRef = useRef<Set<string>>(new Set());
  const lastComposedRef = useRef<string | null>(null);
  const valueRef = useRef(value);
  const onChangeRef = useRef(onChange);
  const errorTimerRef = useRef<number | null>(null);

  valueRef.current = value;
  onChangeRef.current = onChange;

  const showTransientError = useCallback((message: string) => {
    setError(message);
    if (errorTimerRef.current !== null) {
      window.clearTimeout(errorTimerRef.current);
    }
    errorTimerRef.current = window.setTimeout(() => {
      setError(null);
      errorTimerRef.current = null;
    }, 4000);
  }, []);

  const stopSession = useCallback((abort = false) => {
    const session = sessionRef.current;
    sessionRef.current = null;
    knownValuesRef.current.clear();
    lastComposedRef.current = null;
    setListening(false);
    releaseActiveSpeechSession(stopSessionRef.current);
    session?.stop(abort);
  }, []);

  const stopSessionRef = useRef<() => void>(() => {});
  stopSessionRef.current = () => stopSession(false);

  // Stop listening if the input becomes disabled
  useEffect(() => {
    if (disabled && sessionRef.current) {
      stopSession(true);
    }
  }, [disabled, stopSession]);

  // Stop listening if the field value was edited or cleared externally while dictating,
  // while tolerating multiple back-to-back interim dictation updates before React commits.
  useEffect(() => {
    if (!sessionRef.current || lastComposedRef.current === null) return;
    if (value === lastComposedRef.current) {
      knownValuesRef.current = new Set([value]);
      return;
    }
    if (!knownValuesRef.current.has(value)) {
      stopSession(true);
    }
  }, [value, stopSession]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      if (errorTimerRef.current !== null) {
        window.clearTimeout(errorTimerRef.current);
      }
      if (sessionRef.current) {
        stopSession(true);
      }
    };
  }, [stopSession]);

  if (!supported) return null;

  const startSession = () => {
    const Ctor = getSpeechRecognitionConstructor();
    if (!Ctor || disabled) return;

    setError(null);
    claimActiveSpeechSession(stopSessionRef.current);

    const currentValue = valueRef.current;
    const el = inputRef?.current ?? null;
    const isFocused = Boolean(el && document.activeElement === el);
    const startIdx =
      isFocused && typeof el?.selectionStart === "number"
        ? el.selectionStart
        : currentValue.length;
    const endIdx =
      isFocused && typeof el?.selectionEnd === "number"
        ? el.selectionEnd
        : startIdx;

    knownValuesRef.current = new Set([currentValue]);
    lastComposedRef.current = currentValue;

    const session = createSpeechDictationSession({
      createRecognition: () => new Ctor(),
      continuous: shouldUseContinuousRecognition(),
      initialAnchor: {
        before: currentValue.slice(0, startIdx),
        after: currentValue.slice(endIdx),
      },
      onUpdate: ({ value: nextValue, caret }) => {
        if (sessionRef.current !== session) return;
        knownValuesRef.current.add(nextValue);
        lastComposedRef.current = nextValue;
        onChangeRef.current(nextValue);

        const targetEl = inputRef?.current;
        if (targetEl && document.activeElement === targetEl) {
          requestAnimationFrame(() => {
            if (document.activeElement === targetEl) {
              try {
                targetEl.setSelectionRange(caret, caret);
              } catch {
                // Ignore inputs that do not support setSelectionRange
              }
            }
          });
        }
      },
      onError: (msg) => {
        if (sessionRef.current !== session) return;
        showTransientError(msg);
      },
      onEnd: () => {
        if (sessionRef.current !== session) return;
        sessionRef.current = null;
        knownValuesRef.current.clear();
        lastComposedRef.current = null;
        setListening(false);
        releaseActiveSpeechSession(stopSessionRef.current);
      },
    });

    sessionRef.current = session;
    setListening(true);

    if (el && !isFocused) {
      el.focus();
    }

    session.start();
  };

  const handleToggle = () => {
    if (listening) {
      stopSession(false);
    } else {
      startSession();
    }
  };

  const iconClass =
    size === "xs" ? "w-3 h-3" : size === "md" ? "w-[18px] h-[18px]" : "w-3.5 h-3.5";
  const padClass =
    size === "xs" ? "p-1.5 sm:p-1" : size === "md" ? "w-10 h-10" : "p-1.5";
  const label = listening
    ? "Stop dictation"
    : error
      ? error
      : ariaLabel;

  return (
    <button
      type="button"
      onMouseDown={(e) => {
        // Keep focus & caret selection inside the target input field
        e.preventDefault();
      }}
      onClick={handleToggle}
      disabled={disabled}
      aria-label={label}
      aria-pressed={listening}
      title={label}
      className={`inline-flex items-center justify-center rounded-full transition-[colors,transform] active:scale-95 cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${padClass} ${
        listening
          ? "text-red-600 dark:text-red-400 bg-red-500/10 ring-1 ring-red-500/30 animate-pulse"
          : error
            ? "text-red-600 dark:text-red-400 hover:bg-red-500/10"
            : "text-neutral-400 hover:text-black dark:text-neutral-500 dark:hover:text-white hover:bg-neutral-100 dark:hover:bg-neutral-800/80"
      } ${className}`.trim()}
    >
      {listening ? (
        <Square className={`${iconClass} fill-current`} />
      ) : error ? (
        <MicOff className={iconClass} />
      ) : (
        <Mic className={iconClass} />
      )}
    </button>
  );
};
