import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Plus, Search, X } from "lucide-react";
import type { ProjectSummary } from "../types";

interface ProjectSwitcherProps {
  projects: ProjectSummary[];
  selectedId: string | null;
  isCrossProjectView: boolean;
  onSelectProject: (projectId: string) => void;
  onSelectAllProjects: () => void;
  onCreateProject?: () => void;
  initialOpen?: boolean;
  initialQuery?: string;
}

export const filterSwitcherProjects = (
  projects: ReadonlyArray<ProjectSummary>,
  rawQuery: string,
): ProjectSummary[] => {
  const q = rawQuery.trim().toLowerCase();
  if (!q) return [...projects];
  const tokens = q.split(/\s+/).filter(Boolean);
  const scored: Array<{ project: ProjectSummary; rank: number; idx: number }> = [];
  projects.forEach((project, idx) => {
    const name = project.name.toLowerCase();
    const slug = (project.slug ?? "").toLowerCase();
    const status = (project.status ?? "").toLowerCase();
    const hay = `${name} ${slug} ${status}`;
    if (!tokens.every((t) => hay.includes(t))) return;
    const rank =
      name.startsWith(q) || slug.startsWith(q)
        ? 0
        : name.includes(q) || slug.includes(q)
          ? 1
          : 2;
    scored.push({ project, rank, idx });
  });
  scored.sort((a, b) => a.rank - b.rank || a.idx - b.idx);
  return scored.map((s) => s.project);
};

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

type SwitcherOption =
  | { kind: "all" }
  | { kind: "project"; project: ProjectSummary }
  | { kind: "create" };

export const ProjectSwitcher = ({
  projects,
  selectedId,
  isCrossProjectView,
  onSelectProject,
  onSelectAllProjects,
  onCreateProject,
  initialOpen = false,
  initialQuery = "",
}: ProjectSwitcherProps) => {
  const [open, setOpen] = useState(initialOpen);
  const [query, setQuery] = useState(initialQuery);
  const [highlightedIndex, setHighlightedIndex] = useState<number>(-1);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const selectedProject = useMemo(
    () =>
      !isCrossProjectView && selectedId
        ? (projects.find((p) => p.id === selectedId) ?? null)
        : null,
    [isCrossProjectView, projects, selectedId],
  );

  const trimmedQuery = query.trim().toLowerCase();
  const filteredProjects = useMemo(
    () => filterSwitcherProjects(projects, query),
    [projects, query],
  );

  const showAllOption =
    projects.length > 0 &&
    (!trimmedQuery || "all projects".includes(trimmedQuery));
  const hasCreateOption = Boolean(onCreateProject);

  const visibleOptions = useMemo<SwitcherOption[]>(() => {
    const list: SwitcherOption[] = [];
    if (projects.length === 0) {
      if (hasCreateOption) list.push({ kind: "create" });
      return list;
    }
    if (showAllOption) list.push({ kind: "all" });
    for (const p of filteredProjects) {
      list.push({ kind: "project", project: p });
    }
    if (hasCreateOption) list.push({ kind: "create" });
    return list;
  }, [projects.length, showAllOption, filteredProjects, hasCreateOption]);

  const totalOptions = visibleOptions.length;

  const selectedOptionIndex = useMemo(() => {
    if (projects.length === 0) return hasCreateOption ? 0 : -1;
    if (trimmedQuery) {
      // When actively searching, highlight the first project match (or first visible option)
      const firstProjIdx = visibleOptions.findIndex((o) => o.kind === "project");
      if (firstProjIdx >= 0) return firstProjIdx;
      return visibleOptions.length > 0 ? 0 : -1;
    }
    if (isCrossProjectView || !selectedId) {
      return visibleOptions.findIndex((o) => o.kind === "all");
    }
    const idx = visibleOptions.findIndex(
      (o) => o.kind === "project" && o.project.id === selectedId,
    );
    return idx >= 0 ? idx : 0;
  }, [
    projects.length,
    hasCreateOption,
    trimmedQuery,
    visibleOptions,
    isCrossProjectView,
    selectedId,
  ]);

  const triggerLabel = formatTriggerLabel(projects, selectedProject);

  const closeMenu = (restoreFocus = false) => {
    setOpen(false);
    setQuery("");
    if (restoreFocus) triggerRef.current?.focus();
  };

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: PointerEvent | MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        closeMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        closeMenu(true);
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
    if (projects.length > 0) {
      searchInputRef.current?.focus();
    }
  }, [open, projects.length]);

  useEffect(() => {
    if (!open) return;
    setHighlightedIndex(
      selectedOptionIndex >= 0
        ? selectedOptionIndex
        : totalOptions > 0
          ? 0
          : -1,
    );
  }, [open, selectedOptionIndex, totalOptions]);

  useEffect(() => {
    if (!open || highlightedIndex < 0) return;
    optionRefs.current[highlightedIndex]?.scrollIntoView?.({
      block: "nearest",
    });
  }, [open, highlightedIndex]);

  const selectOptionAt = (index: number) => {
    const opt = visibleOptions[index];
    if (!opt) return;
    closeMenu(opt.kind !== "create");
    if (opt.kind === "create") {
      onCreateProject?.();
      return;
    }
    if (opt.kind === "all") {
      onSelectAllProjects();
      return;
    }
    onSelectProject(opt.project.id);
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent) => {
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        setOpen(true);
      } else if (
        projects.length > 0 &&
        e.key.length === 1 &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        e.key !== " "
      ) {
        e.preventDefault();
        setQuery(e.key);
        setOpen(true);
      }
      return;
    }
    handleListKeyDown(e);
  };

  const handleListKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      if (query) {
        setQuery("");
        searchInputRef.current?.focus();
      } else {
        closeMenu(true);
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
    } else if (e.key === "Enter" && highlightedIndex >= 0) {
      e.preventDefault();
      selectOptionAt(highlightedIndex);
    }
  };

  let runningOptionIndex = 0;
  const allOptionIdx = showAllOption ? runningOptionIndex++ : -1;
  const projectOptionStartIdx = runningOptionIndex;
  runningOptionIndex += filteredProjects.length;
  const createOptionIdx = hasCreateOption
    ? projects.length > 0
      ? runningOptionIndex
      : 0
    : -1;

  return (
    <div ref={containerRef} className="relative -mx-1 min-w-0 max-w-full sm:max-w-[240px]">
      <button
        ref={triggerRef}
        type="button"
        aria-label="Select project"
        aria-haspopup="listbox"
        aria-expanded={open}
        title={triggerLabel}
        onClick={() => {
          if (open) closeMenu(false);
          else setOpen(true);
        }}
        onKeyDown={handleTriggerKeyDown}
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
          onKeyDown={handleListKeyDown}
          className="absolute left-0 top-full mt-2 z-50 w-max min-w-[200px] max-w-[min(280px,calc(100vw-2rem))] rounded-2xl bg-white dark:bg-[#141414] border border-neutral-200 dark:border-neutral-800 shadow-lg p-1.5"
        >
          {projects.length > 0 && (
            <div className="px-2 pb-1.5 mb-1 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center gap-1.5">
              <Search
                aria-hidden="true"
                className="w-3.5 h-3.5 text-neutral-400 shrink-0"
              />
              <input
                ref={searchInputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleListKeyDown}
                placeholder="Search projects…"
                aria-label="Search projects"
                autoComplete="off"
                spellCheck={false}
                className="w-full min-w-[140px] py-1 text-sm bg-transparent text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-500 focus:outline-none"
              />
              {query && (
                <button
                  type="button"
                  aria-label="Clear search"
                  onClick={() => {
                    setQuery("");
                    searchInputRef.current?.focus();
                  }}
                  className="p-0.5 text-neutral-400 hover:text-neutral-700 dark:hover:text-neutral-200 cursor-pointer shrink-0"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          )}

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
                {showAllOption && (
                  <>
                    <button
                      ref={(el) => {
                        optionRefs.current[allOptionIdx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isCrossProjectView}
                      onMouseEnter={() => setHighlightedIndex(allOptionIdx)}
                      onClick={() => selectOptionAt(allOptionIdx)}
                      className={`w-full px-3 py-2 rounded-xl text-sm whitespace-nowrap flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                        isCrossProjectView
                          ? "bg-neutral-100/90 dark:bg-neutral-800/80 text-neutral-950 dark:text-white font-medium"
                          : highlightedIndex === allOptionIdx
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

                    {filteredProjects.length > 0 && (
                      <div
                        role="separator"
                        className="my-1 border-t border-neutral-100 dark:border-neutral-800/80"
                      />
                    )}
                  </>
                )}

                {filteredProjects.length === 0 && !showAllOption ? (
                  <div className="px-3 py-2.5 text-xs text-neutral-400 dark:text-neutral-500">
                    No matching projects
                  </div>
                ) : (
                  filteredProjects.map((p, idx) => {
                    const optIdx = projectOptionStartIdx + idx;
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
                  })
                )}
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
                  optionRefs.current[createOptionIdx] = el;
                }}
                type="button"
                role="option"
                aria-selected={false}
                onMouseEnter={() => setHighlightedIndex(createOptionIdx)}
                onClick={() => selectOptionAt(createOptionIdx)}
                className={`w-full px-3 py-2 rounded-xl text-sm whitespace-nowrap flex items-center gap-2 text-left transition-colors cursor-pointer ${
                  highlightedIndex === createOptionIdx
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
