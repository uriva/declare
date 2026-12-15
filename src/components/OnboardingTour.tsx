import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { X } from "lucide-react";
import {
  buildOnboardingTourSteps,
  computeTourPopoverPosition,
  type RectLike,
} from "../lib/onboardingTour";

interface OnboardingTourProps {
  shortcutLabel: string;
  onFinish: () => void;
}

const findVisibleTargetRect = (targets: string[]): RectLike | null => {
  if (typeof document === "undefined") return null;
  for (const name of targets) {
    const nodes = document.querySelectorAll<HTMLElement>(`[data-tour="${name}"]`);
    for (const node of nodes) {
      const rect = node.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return {
          top: rect.top,
          left: rect.left,
          width: rect.width,
          height: rect.height,
        };
      }
    }
  }
  return null;
};

export const OnboardingTour = ({
  shortcutLabel,
  onFinish,
}: OnboardingTourProps) => {
  const steps = useMemo(
    () => buildOnboardingTourSteps(shortcutLabel),
    [shortcutLabel],
  );
  const [stepIdx, setStepIdx] = useState(0);
  const [targetRect, setTargetRect] = useState<RectLike | null>(null);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1280,
    height: typeof window !== "undefined" ? window.innerHeight : 800,
  }));
  const [popoverSize, setPopoverSize] = useState({ width: 320, height: 196 });
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const step = steps[stepIdx] ?? steps[0];
  const isLast = stepIdx >= steps.length - 1;

  useEffect(() => {
    const measure = () => {
      setViewport({ width: window.innerWidth, height: window.innerHeight });
      setTargetRect(findVisibleTargetRect(step.targets));
    };
    measure();
    const raf = requestAnimationFrame(measure);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [step]);

  useLayoutEffect(() => {
    const el = popoverRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      setPopoverSize({ width: rect.width, height: rect.height });
    }
  }, [stepIdx, viewport.width, viewport.height]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onFinish();
      } else if (e.key === "ArrowRight" || e.key === "Enter") {
        e.preventDefault();
        if (isLast) onFinish();
        else setStepIdx((i) => Math.min(i + 1, steps.length - 1));
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        setStepIdx((i) => Math.max(i - 1, 0));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isLast, onFinish, steps.length]);

  const pad = 6;
  const spotlight = targetRect
    ? {
        top: Math.max(4, targetRect.top - pad),
        left: Math.max(4, targetRect.left - pad),
        width: Math.min(
          viewport.width - 8,
          targetRect.width + pad * 2,
        ),
        height: Math.min(
          viewport.height - 8,
          targetRect.height + pad * 2,
        ),
      }
    : null;

  const popoverPos = computeTourPopoverPosition({
    target: spotlight,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
    popoverWidth: popoverSize.width,
    popoverHeight: popoverSize.height,
    preferredPlacement: step.preferredPlacement,
  });

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Workspace tour: ${step.title}`}
      className="fixed inset-0 z-50"
    >
      {/* Dim backdrop with rounded spotlight cutout */}
      <svg
        aria-hidden="true"
        onClick={onFinish}
        className="fixed inset-0 w-full h-full cursor-default"
      >
        <defs>
          <mask id="declare-tour-spotlight-mask">
            <rect width="100%" height="100%" fill="white" />
            {spotlight && (
              <rect
                x={spotlight.left}
                y={spotlight.top}
                width={spotlight.width}
                height={spotlight.height}
                rx={14}
                ry={14}
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          width="100%"
          height="100%"
          fill="rgba(0, 0, 0, 0.48)"
          mask="url(#declare-tour-spotlight-mask)"
        />
      </svg>

      {/* Crisp spotlight ring */}
      {spotlight && (
        <div
          aria-hidden="true"
          style={{
            top: spotlight.top,
            left: spotlight.left,
            width: spotlight.width,
            height: spotlight.height,
          }}
          className="fixed pointer-events-none rounded-[14px] ring-2 ring-black/80 dark:ring-white/90 transition-all duration-200"
        />
      )}

      {/* Anchored popover card */}
      <div
        ref={popoverRef}
        style={{
          top: popoverPos.top,
          left: popoverPos.left,
        }}
        className="fixed w-[min(320px,calc(100vw-32px))] rounded-2xl bg-white dark:bg-[#141414] border border-neutral-200 dark:border-neutral-800 shadow-xl p-4 space-y-3 transition-all duration-200"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="space-y-0.5 min-w-0">
            <span className="block font-mono text-[11px] text-neutral-400 dark:text-neutral-500">
              {stepIdx + 1} / {steps.length}
            </span>
            <h2 className="text-sm font-semibold text-neutral-950 dark:text-white">
              {step.title}
            </h2>
          </div>
          <button
            type="button"
            onClick={onFinish}
            aria-label="Skip tour"
            className="p-1 -mr-1 -mt-1 text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <p className="text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">
          {step.description}
        </p>

        <div className="flex items-center justify-between pt-1 gap-2">
          <button
            type="button"
            onClick={onFinish}
            className="text-xs text-neutral-400 hover:text-black dark:text-neutral-500 dark:hover:text-white transition-colors cursor-pointer"
          >
            Skip
          </button>
          <div className="flex items-center gap-1.5">
            {stepIdx > 0 && (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.max(i - 1, 0))}
                className="px-3 py-1.5 text-xs font-medium rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white transition-colors cursor-pointer"
              >
                Back
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (isLast) onFinish();
                else setStepIdx((i) => Math.min(i + 1, steps.length - 1));
              }}
              className="px-3.5 py-1.5 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity cursor-pointer"
            >
              {isLast ? "Done" : "Next"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
