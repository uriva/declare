export interface TourStep {
  id: string;
  targets: string[];
  title: string;
  description: string;
  preferredPlacement?: "bottom" | "top" | "left" | "right";
}

export interface RectLike {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface PopoverPosition {
  top: number;
  left: number;
  placement: "bottom" | "top" | "left" | "right" | "center";
}

export const ONBOARDING_TOUR_STORAGE_KEY = "declare-onboarding-tour-v1";

export const buildOnboardingTourSteps = (shortcutLabel: string): TourStep[] => [
  {
    id: "document",
    targets: ["doc-canvas", "tab-doc"],
    title: "Your Dashboard",
    description:
      "Glanceable project status, live metrics, and breakdowns at a glance — your connected agent keeps it updated as it learns.",
    preferredPlacement: "top",
  },
  {
    id: "highlights",
    targets: ["tab-feed", "side-highlights"],
    title: "Highlights feed",
    description:
      "Track dashboard edits, wins, lowlights, notable fixes, campaigns, and theses in one reverse-chronological project feed.",
    preferredPlacement: "bottom",
  },
  {
    id: "chat",
    targets: ["tab-chat"],
    title: "Private Chat",
    description:
      "Talk directly with Claire in a private per-user thread — ask questions, explore data, or brainstorm without cluttering shared Issues.",
    preferredPlacement: "bottom",
  },
  {
    id: "issues",
    targets: ["tab-issues"],
    title: "Issues",
    description:
      "Shared trackable work — Claire opens issues when she needs a decision or hits a blocker, and you can press " +
      shortcutLabel +
      " anytime to open one.",
    preferredPlacement: "bottom",
  },
  {
    id: "knowledge",
    targets: ["tab-knowledge"],
    title: "Knowledge",
    description:
      "Project overview, goals, focus, constraints, and strategy live here so your Dashboard stays focused on live metrics.",
    preferredPlacement: "bottom",
  },
  {
    id: "log",
    targets: ["tab-events"],
    title: "Live Log",
    description:
      "Follow your agent in real time — active work, document edits, checks, webhooks, and scheduled wakeups are all recorded here.",
    preferredPlacement: "bottom",
  },
  {
    id: "ask-claire",
    targets: ["ask-claire"],
    title: "Ask your agent anytime",
    description: `Open an issue for Claire, send a private chat message, jump to your next issue, or switch projects anytime — or press ${shortcutLabel}.`,
    preferredPlacement: "bottom",
  },
];

export const hasCompletedOnboardingTour = (
  storage: Pick<Storage, "getItem"> | null | undefined = typeof window !==
  "undefined"
    ? window.localStorage
    : null,
): boolean => {
  if (!storage) return true;
  try {
    return storage.getItem(ONBOARDING_TOUR_STORAGE_KEY) === "done";
  } catch {
    return true;
  }
};

export const markOnboardingTourCompleted = (
  storage: Pick<Storage, "setItem"> | null | undefined = typeof window !==
  "undefined"
    ? window.localStorage
    : null,
): void => {
  if (!storage) return;
  try {
    storage.setItem(ONBOARDING_TOUR_STORAGE_KEY, "done");
  } catch {
    // ignore storage quota / privacy mode errors
  }
};

/**
 * Auto-start the guided tour once for new users landing on a brand-new starter
 * project so returning users with existing projects aren't interrupted.
 */
export const shouldAutoStartOnboardingTour = ({
  completed,
  isStarterProject,
  projectsCount,
  isKilled,
}: {
  completed: boolean;
  isStarterProject: boolean;
  projectsCount: number;
  isKilled: boolean;
}): boolean => {
  if (completed || isKilled) return false;
  return isStarterProject && projectsCount <= 1;
};

const clamp = (value: number, min: number, max: number): number =>
  Math.min(Math.max(value, min), Math.max(min, max));

export const computeTourPopoverPosition = ({
  target,
  viewportWidth,
  viewportHeight,
  popoverWidth,
  popoverHeight,
  preferredPlacement = "bottom",
  gap = 14,
  margin = 16,
}: {
  target: RectLike | null;
  viewportWidth: number;
  viewportHeight: number;
  popoverWidth: number;
  popoverHeight: number;
  preferredPlacement?: "bottom" | "top" | "left" | "right";
  gap?: number;
  margin?: number;
}): PopoverPosition => {
  const maxLeft = Math.max(margin, viewportWidth - popoverWidth - margin);
  const maxTop = Math.max(margin, viewportHeight - popoverHeight - margin);

  if (!target || target.width <= 0 || target.height <= 0) {
    return {
      left: Math.round((viewportWidth - popoverWidth) / 2),
      top: Math.round((viewportHeight - popoverHeight) / 2),
      placement: "center",
    };
  }

  const targetRight = target.left + target.width;
  const targetBottom = target.top + target.height;
  const centerX = target.left + target.width / 2 - popoverWidth / 2;
  const centerY = target.top + target.height / 2 - popoverHeight / 2;

  const fitsBottom = targetBottom + gap + popoverHeight + margin <= viewportHeight;
  const fitsTop = target.top - gap - popoverHeight >= margin;
  const fitsLeft = target.left - gap - popoverWidth >= margin;
  const fitsRight = targetRight + gap + popoverWidth + margin <= viewportWidth;

  const candidates: Array<"bottom" | "top" | "left" | "right"> = [
    preferredPlacement,
    "bottom",
    "top",
    "left",
    "right",
  ];

  for (const placement of candidates) {
    if (placement === "bottom" && fitsBottom) {
      return {
        placement,
        left: Math.round(clamp(centerX, margin, maxLeft)),
        top: Math.round(clamp(targetBottom + gap, margin, maxTop)),
      };
    }
    if (placement === "top" && fitsTop) {
      return {
        placement,
        left: Math.round(clamp(centerX, margin, maxLeft)),
        top: Math.round(clamp(target.top - gap - popoverHeight, margin, maxTop)),
      };
    }
    if (placement === "left" && fitsLeft) {
      return {
        placement,
        left: Math.round(clamp(target.left - gap - popoverWidth, margin, maxLeft)),
        top: Math.round(clamp(centerY, margin, maxTop)),
      };
    }
    if (placement === "right" && fitsRight) {
      return {
        placement,
        left: Math.round(clamp(targetRight + gap, margin, maxLeft)),
        top: Math.round(clamp(centerY, margin, maxTop)),
      };
    }
  }

  // Fallback for very tall targets (like the middle document canvas): anchor cleanly near bottom-center
  return {
    placement: "center",
    left: Math.round(clamp(centerX, margin, maxLeft)),
    top: Math.round(clamp(viewportHeight - popoverHeight - margin * 2, margin, maxTop)),
  };
};
