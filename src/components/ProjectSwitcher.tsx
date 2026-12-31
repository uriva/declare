import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Plus } from "lucide-react";
import type { ProjectSummary } from "../types";

interface ProjectSwitcherProps {
  projects: ProjectSummary[];
  selectedId: string | null;
  isCrossProjectView: boolean;
  onSelectProject: (projectId: string) => void;
  onSelectAllProjects: () => void;
  onCreateProject?: () => void;
  initialOpen?: boolean;
}

const formatTriggerLabel = (
  projects: ProjectSummary[],
  selectedProject: ProjectSummary | null,
): string => {
  if (projects.length === 0) return "no projects";
  if (!selectedProject) return "all projects";
  if (selectedProject.status === "paused") {
    return `${selectedProject.name} (paused)`;
  }
  if (selectedProject.status === "killed") {
    return `${selectedProject.name} (killed)`;
  }
  return selectedProject.name;
};

export const ProjectSwitcher = ({
  projects,
  selectedId,
  isCrossProjectView,
  onSelectProject,
  onSelectAllProjects,
  onCreateProject,
  initialOpen = false,
}: ProjectSwitcherProps) => {
  const [open, setOpen] = useState(initialOpen);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const selectedProject = useMemo(
    () =>
      !isCrossProjectView && selectedId
        ? (projects.find((p) => p.id === selectedId) ?? null)
        : null,
    [isCrossProjectView, projects, selectedId],
  );

  // Index 0 = "All projects", indices 1..N = projects, optional last index = "New project"
  const hasCreateOption = Boolean(onCreateProject);
  const createOptionIndex = hasCreateOption
    ? projects.length > 0
      ? projects.length + 1
      : 0
    : -1;
  const totalOptions =
    projects.length > 0
      ? projects.length + 1 + (hasCreateOption ? 1 : 0)
      : hasCreateOption
        ? 1
        : 0;
  const selectedIndex = useMemo(() => {
    if (projects.length === 0) return -1;
    if (isCrossProjectView || !selectedId) return 0;
    const idx = projects.findIndex((p) => p.id === selectedId);
    return idx >= 0 ? idx + 1 : 0;
  }, [isCrossProjectView, projects, selectedId]);

  const triggerLabel = formatTriggerLabel(projects, selectedProject);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent | MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setHighlightedIndex(selectedIndex >= 0 ? selectedIndex : totalOptions > 0 ? 0 : -1);
  }, [open, selectedIndex, totalOptions]);

  useEffect(() => {
    if (!open || highlightedIndex < 0) return;
    optionRefs.current[highlightedIndex]?.scrollIntoView?.({
      block: "nearest",
    });
  }, [open, highlightedIndex]);

  const selectOptionAt = (index: number) => {
    setOpen(false);
    if (hasCreateOption && index === createOptionIndex) {
      onCreateProject?.();
      return;
    }
    triggerRef.current?.focus();
    if (index === 0) {
      if (projects.length > 0) onSelectAllProjects();
      return;
    }
    const proj = projects[index - 1];
    if (proj) onSelectProject(proj.id);
  };

  const handleKeyNavigation = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setOpen(true);
      }
      return;
    }
    if (totalOptions === 0) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setHighlightedIndex((prev) => (prev + 1) % totalOptions);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setHighlightedIndex((prev) =>
        prev <= 0 ? totalOptions - 1 : prev - 1,
      );
    } else if (e.key === "Home") {
      e.preventDefault();
      setHighlightedIndex(0);
    } else if (e.key === "End") {
      e.preventDefault();
      setHighlightedIndex(totalOptions - 1);
    } else if (e.key === "Enter" && highlightedIndex >= 0) {
      e.preventDefault();
      selectOptionAt(highlightedIndex);
    }
  };

  return (
    <div ref={containerRef} className="relative -mx-1 min-w-0 max-w-full sm:max-w-[240px]">
      <button
        ref={triggerRef}
        type="button"
        aria-label="Select project"
        aria-haspopup="listbox"
        aria-expanded={open}
        title={triggerLabel}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={handleKeyNavigation}
        className="inline-flex items-center gap-1.5 min-h-[36px] px-2 rounded-lg text-sm sm:text-[15px] font-medium text-neutral-900 dark:text-neutral-100 hover:bg-neutral-100/80 dark:hover:bg-neutral-900 transition-colors cursor-pointer min-w-0 max-w-full focus:outline-none focus-visible:ring-2 focus-visible:ring-neutral-400/60 dark:focus-visible:ring-neutral-600"
      >
        {selectedProject && selectedProject.unreadIssuesCount > 0 && (
          <span
            aria-hidden="true"
            className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"
          />
        )}
        <span className="truncate">{triggerLabel}</span>
        <ChevronDown
          aria-hidden="true"
          className={`w-3.5 h-3.5 text-neutral-400 transition-transform shrink-0 ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div
          role="listbox"
          aria-label="Projects"
          onKeyDown={handleKeyNavigation}
          className="absolute left-0 top-full mt-2 z-50 w-max min-w-[164px] max-w-[min(280px,calc(100vw-2rem))] rounded-2xl bg-white dark:bg-[#141414] border border-neutral-200 dark:border-neutral-800 shadow-lg p-1.5"
        >
          <div className="max-h-[min(60vh,360px)] overflow-y-auto overscroll-y-contain space-y-0.5">
            {projects.length === 0 ? (
              onCreateProject ? (
                <button
                  ref={(el) => {
                    optionRefs.current[0] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={false}
                  onMouseEnter={() => setHighlightedIndex(0)}
                  onClick={() => selectOptionAt(0)}
                  className={`w-full px-3 py-2 rounded-xl text-sm whitespace-nowrap flex items-center gap-2 text-left font-medium transition-colors cursor-pointer ${
                    highlightedIndex === 0
                      ? "bg-neutral-100/80 dark:bg-neutral-800/70 text-neutral-950 dark:text-white"
                      : "text-neutral-800 dark:text-neutral-100 hover:bg-neutral-100/80 dark:hover:bg-neutral-800/70"
                  }`}
                >
                  <Plus
                    aria-hidden="true"
                    className="w-3.5 h-3.5 text-neutral-500 dark:text-neutral-400 shrink-0"
                  />
                  <span>New project</span>
                </button>
              ) : (
                <div className="px-3 py-2.5 text-sm text-neutral-400 dark:text-neutral-500">
                  No projects
                </div>
              )
            ) : (
              <>
                <button
                  ref={(el) => {
                    optionRefs.current[0] = el;
                  }}
                  type="button"
                  role="option"
                  aria-selected={isCrossProjectView}
                  onMouseEnter={() => setHighlightedIndex(0)}
                  onClick={() => selectOptionAt(0)}
                  className={`w-full px-3 py-2 rounded-xl text-sm whitespace-nowrap flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                    isCrossProjectView
                      ? "bg-neutral-100/90 dark:bg-neutral-800/80 text-neutral-950 dark:text-white font-medium"
                      : highlightedIndex === 0
                        ? "bg-neutral-100/70 dark:bg-neutral-800/60 text-neutral-900 dark:text-neutral-100"
                        : "text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100/70 dark:hover:bg-neutral-800/60"
                  }`}
                >
                  <span className="truncate">All projects</span>
                  <Check
                    aria-hidden="true"
                    className={`w-3.5 h-3.5 text-neutral-500 dark:text-neutral-400 shrink-0 ${
                      isCrossProjectView ? "opacity-100" : "opacity-0"
                    }`}
                  />
                </button>

                <div
                  role="separator"
                  className="my-1 border-t border-neutral-100 dark:border-neutral-800/80"
                />

                {projects.map((p, idx) => {
                  const optIdx = idx + 1;
                  const isSelected = !isCrossProjectView && p.id === selectedId;
                  const isHighlighted = highlightedIndex === optIdx;
                  return (
                    <button
                      key={p.id}
                      ref={(el) => {
                        optionRefs.current[optIdx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      onMouseEnter={() => setHighlightedIndex(optIdx)}
                      onClick={() => selectOptionAt(optIdx)}
                      className={`w-full px-3 py-2 rounded-xl text-sm whitespace-nowrap flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                        isSelected
                          ? "bg-neutral-100/90 dark:bg-neutral-800/80 text-neutral-950 dark:text-white font-medium"
                          : isHighlighted
                            ? "bg-neutral-100/70 dark:bg-neutral-800/60 text-neutral-900 dark:text-neutral-100"
                            : "text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100/70 dark:hover:bg-neutral-800/60"
                      }`}
                    >
                      <span className="flex items-center gap-2 min-w-0">
                        {p.unreadIssuesCount > 0 && (
                          <span
                            aria-hidden="true"
                            className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"
                          />
                        )}
                        <span className="truncate">{p.name}</span>
                        {p.status !== "active" && (
                          <span className="text-xs font-normal text-neutral-400 dark:text-neutral-500 shrink-0">
                            {p.status}
                          </span>
                        )}
                      </span>
                      <Check
                        aria-hidden="true"
                        className={`w-3.5 h-3.5 text-neutral-500 dark:text-neutral-400 shrink-0 ${
                          isSelected ? "opacity-100" : "opacity-0"
                        }`}
                      />
                    </button>
                  );
                })}
              </>
            )}
          </div>
          {projects.length > 0 && onCreateProject && (
            <>
              <div
                role="separator"
                className="my-1 border-t border-neutral-100 dark:border-neutral-800/80"
              />
              <button
                ref={(el) => {
                  optionRefs.current[createOptionIndex] = el;
                }}
                type="button"
                role="option"
                aria-selected={false}
                onMouseEnter={() => setHighlightedIndex(createOptionIndex)}
                onClick={() => selectOptionAt(createOptionIndex)}
                className={`w-full px-3 py-2 rounded-xl text-sm whitespace-nowrap flex items-center gap-2 text-left transition-colors cursor-pointer ${
                  highlightedIndex === createOptionIndex
                    ? "bg-neutral-100/70 dark:bg-neutral-800/60 text-neutral-950 dark:text-white"
                    : "text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100/70 dark:hover:bg-neutral-800/60"
                }`}
              >
                <Plus
                  aria-hidden="true"
                  className="w-3.5 h-3.5 text-neutral-400 shrink-0"
                />
                <span>New project</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
