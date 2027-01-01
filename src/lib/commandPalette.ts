import type {
  AssignedIssueSummary,
  Issue,
  Project,
  ProjectSummary,
} from "../types";
import { isInUserQueue } from "./issues";
import type { CrossProjectTab, WorkspaceTab } from "./urls";

export interface PaletteTabIndicator {
  badge?: string | null;
  hasNotificationDot?: boolean;
  hasActiveDot?: boolean;
}

export type PaletteTabOption =
  | {
      kind: "tab";
      scope: "project";
      tab: WorkspaceTab;
      label: string;
      badge?: string | null;
      hasNotificationDot?: boolean;
      hasActiveDot?: boolean;
      score: number;
    }
  | {
      kind: "tab";
      scope: "cross_project";
      tab: CrossProjectTab;
      label: string;
      badge?: string | null;
      hasNotificationDot?: boolean;
      hasActiveDot?: boolean;
      score: number;
    };

export interface PaletteProjectOption {
  kind: "project";
  project: ProjectSummary;
  score: number;
}

export interface PaletteNextIssueOption {
  kind: "next_issue";
  issue: AssignedIssueSummary | null;
  score: number;
  disabled: boolean;
}

export interface PaletteAllAssignedIssuesOption {
  kind: "all_assigned_issues";
  score: number;
}

export interface PaletteClaireOption {
  kind: "claire";
  prompt: string;
}

export interface PaletteClaireChatOption {
  kind: "claire_chat";
  prompt: string;
}

export interface PaletteBroadcastAllOption {
  kind: "broadcast_all";
  prompt: string;
  projectCount: number;
}

export type PaletteOption =
  | PaletteTabOption
  | PaletteProjectOption
  | PaletteNextIssueOption
  | PaletteAllAssignedIssuesOption
  | PaletteClaireOption
  | PaletteClaireChatOption
  | PaletteBroadcastAllOption;

export const isPaletteOptionDisabled = (option: PaletteOption): boolean =>
  option.kind === "next_issue" && (option.disabled || option.issue === null);

export const findFirstEnabledOptionIndex = (
  options: PaletteOption[],
): number => options.findIndex((o) => !isPaletteOptionDisabled(o));

export const stepEnabledOptionIndex = (
  options: PaletteOption[],
  currentIndex: number,
  delta: 1 | -1,
): number => {
  if (options.length === 0) return -1;
  const start =
    currentIndex >= 0 && currentIndex < options.length
      ? currentIndex
      : delta === 1
        ? -1
        : 0;
  for (let step = 1; step <= options.length; step += 1) {
    const idx = (start + delta * step + options.length) % options.length;
    if (!isPaletteOptionDisabled(options[idx])) return idx;
  }
  return -1;
};

const splitWords = (value: string): string[] =>
  value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

const isSubsequence = (needle: string, haystack: string): boolean => {
  let i = 0;
  for (let j = 0; j < haystack.length && i < needle.length; j += 1) {
    if (needle[i] === haystack[j]) i += 1;
  }
  return i === needle.length;
};

const scoreCandidateWords = (words: string[], tokens: string[], q: string): number => {
  if (words.length === 0) return 0;

  // Every query token starts a word in the project name/slug
  if (tokens.every((token) => words.some((w) => w.startsWith(token)))) {
    return tokens.length === 1 ? 650 : 600;
  }

  // Acronym / word-initial match for single-token queries of length >= 2 (e.g. "fs" -> "field-stone")
  if (tokens.length === 1 && q.length >= 2 && words.length >= 2) {
    const initials = words.map((w) => w[0]).join("");
    if (initials.startsWith(q)) return 500;
    if (isSubsequence(q, initials)) return 350;
  }

  return 0;
};

/**
 * Scores how well a project matches a command-palette query.
 * Returns 0 when the query does not match (or when the input is multi-line,
 * which is treated strictly as a message to Claire).
 */
export const scoreProjectMatch = (
  project: Pick<ProjectSummary, "name" | "slug">,
  rawQuery: string,
): number => {
  if (rawQuery.includes("\n")) return 0;
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 1;

  const name = project.name.toLowerCase();
  const slug = project.slug.toLowerCase();

  if (name === q || slug === q) return 1000;
  if (name.startsWith(q) || slug.startsWith(q)) return 800;

  const tokens = q.split(/\s+/).filter(Boolean);
  const wordScore = Math.max(
    scoreCandidateWords(splitWords(project.name), tokens, q),
    scoreCandidateWords(splitWords(project.slug), tokens, q),
  );
  if (wordScore > 0) return wordScore;

  if (name.includes(q) || slug.includes(q)) return 450;

  if (
    tokens.length > 1 &&
    tokens.every((token) => name.includes(token) || slug.includes(token))
  ) {
    return 300;
  }

  return 0;
};

const COMMAND_STOP_WORDS = new Set(["to", "me", "you"]);

const scoreCommandPhrases = (
  primary: string,
  aliases: string[],
  rawQuery: string,
  secondaryAliases: string[] = [],
): number => {
  if (rawQuery.includes("\n")) return 0;
  const q = rawQuery.trim().toLowerCase();
  if (!q) return 1;
  if (q.length < 2) return 0;

  const tokens = q.split(/\s+/).filter(Boolean);
  if (tokens.length === 1 && COMMAND_STOP_WORDS.has(tokens[0])) {
    return 0;
  }

  let best = 0;
  const scorePhrase = (
    phrase: string,
    tier: "primary" | "alias" | "secondary",
  ) => {
    if (phrase === q) {
      best = Math.max(
        best,
        tier === "primary" ? 1000 : tier === "alias" ? 900 : 700,
      );
      return;
    }
    if (phrase.startsWith(q)) {
      best = Math.max(
        best,
        tier === "primary"
          ? q.length >= 3
            ? 800
            : 750
          : tier === "alias"
            ? 750
            : 650,
      );
      return;
    }
    const wordScore = scoreCandidateWords(splitWords(phrase), tokens, q);
    if (wordScore > 0) {
      best = Math.max(
        best,
        tier === "secondary" ? Math.min(wordScore, 550) : wordScore,
      );
    }
  };

  scorePhrase(primary, "primary");
  for (const phrase of aliases) scorePhrase(phrase, "alias");
  for (const phrase of secondaryAliases) scorePhrase(phrase, "secondary");

  return best;
};

const NEXT_ISSUE_PRIMARY = "next issue assigned to me";
const NEXT_ISSUE_ALIASES = [
  "jump to next issue assigned to me",
  "next assigned issue",
];
const NEXT_ISSUE_SECONDARY_ALIASES = ["my issues", "mine"];

/**
 * Scores how well a query matches the "Next issue assigned to me" command.
 * Avoids single-letter and stop-word false positives on project names and
 * English messages addressed to Claire.
 */
export const scoreNextIssueCommand = (rawQuery: string): number =>
  scoreCommandPhrases(
    NEXT_ISSUE_PRIMARY,
    NEXT_ISSUE_ALIASES,
    rawQuery,
    NEXT_ISSUE_SECONDARY_ALIASES,
  );

const ALL_ASSIGNED_ISSUES_PRIMARY = "all issues assigned to me";
const ALL_ASSIGNED_ISSUES_ALIASES = [
  "my issues",
  "all assigned issues",
  "issues assigned to me",
  "assigned to me",
  "assigned to you",
  "issues",
  "mine",
  "/issues",
];

/**
 * Scores how well a query matches the "All issues assigned to me" (/issues) command.
 */
export const scoreAllAssignedIssuesCommand = (rawQuery: string): number =>
  scoreCommandPhrases(
    ALL_ASSIGNED_ISSUES_PRIMARY,
    ALL_ASSIGNED_ISSUES_ALIASES,
    rawQuery,
  );

export interface WorkspaceTabSpec {
  tab: WorkspaceTab;
  label: string;
  aliases: string[];
  secondaryAliases?: string[];
}

export const WORKSPACE_TAB_SPECS: readonly WorkspaceTabSpec[] = [
  {
    tab: "doc",
    label: "Dashboard",
    aliases: ["state", "overview"],
  },
  {
    tab: "feed",
    label: "Feed",
    aliases: ["highlights"],
  },
  {
    tab: "chat",
    label: "Chat",
    aliases: ["private chat"],
  },
  {
    tab: "issues",
    label: "Issues",
    aliases: [],
  },
  {
    tab: "knowledge",
    label: "Knowledge",
    aliases: [
      "doc",
      "docs",
      "document",
      "wiki",
      "goals",
      "constraints",
      "strategy",
    ],
  },
  {
    tab: "events",
    label: "Log",
    aliases: ["events", "activity", "runs"],
  },
  {
    tab: "vault",
    label: "Vault",
    aliases: ["secrets", "keys", "oauth"],
  },
];

export interface CrossProjectTabSpec {
  tab: CrossProjectTab;
  label: string;
  aliases: string[];
  secondaryAliases?: string[];
}

export const CROSS_PROJECT_TAB_SPECS: readonly CrossProjectTabSpec[] = [
  {
    tab: "highlights",
    label: "Highlights",
    aliases: ["feed", "home"],
  },
  {
    tab: "issues",
    label: "Assigned to you",
    aliases: [
      "assigned to me",
      "my issues",
      "all issues",
      "all issues assigned to me",
      "issues",
      "/issues",
      "mine",
    ],
  },
  {
    tab: "projects",
    label: "Projects",
    aliases: ["all projects"],
  },
  {
    tab: "shared",
    label: "Shared",
    aliases: ["shared files", "files"],
  },
];

/**
 * Scores how well a query matches a workspace or cross-project tab.
 */
export const scoreTabMatch = (
  spec: { label: string; aliases: string[]; secondaryAliases?: string[] },
  rawQuery: string,
): number =>
  scoreCommandPhrases(
    spec.label.toLowerCase(),
    spec.aliases,
    rawQuery,
    spec.secondaryAliases,
  );

export const toAssignedIssueSummary = (
  project: Pick<Project, "id" | "slug" | "name">,
  issue: Issue,
): AssignedIssueSummary => ({
  id: issue.id,
  projectId: project.id,
  projectSlug: project.slug,
  projectName: project.name,
  number: issue.number,
  title: issue.title,
  kind: issue.kind,
  tagLabel: issue.tagLabel ?? null,
  tagColor: issue.tagColor ?? null,
  docExcerpt: issue.docExcerpt ?? null,
  createdAt: issue.createdAt,
  updatedAt: issue.updatedAt,
  isUnread: Boolean(issue.isUnread),
  isNotified: Boolean(issue.isNotified),
  notifiedAt: issue.notifiedAt ?? null,
  notifiedCommentId: issue.notifiedCommentId ?? null,
});

/**
 * Updates the cross-project assigned-issues list synchronously for a single
 * mutated issue (e.g. reply, close, reopen, or vault update) so returning to
 * "My issues" never flashes stale entries while `/api/projects` revalidates.
 */
export const syncAssignedIssuesWithIssue = (
  assignedIssues: AssignedIssueSummary[],
  project: Pick<Project, "id" | "slug" | "name" | "status">,
  issue: Issue,
  viewerEmail?: string | null,
  now = Date.now(),
): AssignedIssueSummary[] => {
  const shouldInclude =
    project.status !== "killed" && isInUserQueue(issue, viewerEmail, now);
  const existingIdx = assignedIssues.findIndex((item) => item.id === issue.id);

  if (!shouldInclude) {
    if (existingIdx === -1) return assignedIssues;
    return assignedIssues.filter((item) => item.id !== issue.id);
  }

  const summary = toAssignedIssueSummary(project, issue);
  if (existingIdx === -1) {
    return [summary, ...assignedIssues];
  }
  const next = assignedIssues.slice();
  next[existingIdx] = summary;
  return next;
};

/**
 * Overlays live issues from the currently loaded project onto the cross-project
 * assigned-issues list so optimistic read/unread/reply updates are reflected immediately.
 */
export const mergeAssignedIssues = (
  assignedIssues: AssignedIssueSummary[],
  activeDetail: {
    project: Pick<Project, "id" | "slug" | "name" | "status">;
    issues: Issue[];
  } | null,
  viewerEmail?: string | null,
): AssignedIssueSummary[] => {
  if (!activeDetail) return assignedIssues;

  const { project, issues } = activeDetail;
  const others = assignedIssues.filter((item) => item.projectId !== project.id);
  if (project.status === "killed") {
    return others;
  }

  const currentProjectAssigned: AssignedIssueSummary[] = issues
    .filter((issue) => isInUserQueue(issue, viewerEmail))
    .map((issue) => toAssignedIssueSummary(project, issue));

  return [...currentProjectAssigned, ...others];
};

export interface PickNextAssignedIssueInput {
  assignedIssues: AssignedIssueSummary[];
  projects: Array<Pick<ProjectSummary, "id">>;
  currentProjectId: string | null;
  currentIssueNumber: number | null;
}

/**
 * Picks the next open issue assigned to the current user across all projects:
 * 1. Never returns the exact issue currently being viewed.
 * 2. Prefers unread assigned issues first (current project before other projects, newest first).
 * 3. When all remaining assigned issues are read, cycles deterministically through them in
 *    stable project order (newest first within each project) so repeated jumps visit every issue.
 */
export const pickNextAssignedIssue = ({
  assignedIssues,
  projects,
  currentProjectId,
  currentIssueNumber,
}: PickNextAssignedIssueInput): AssignedIssueSummary | null => {
  if (assignedIssues.length === 0) return null;

  const isCurrent = (issue: AssignedIssueSummary): boolean =>
    currentProjectId !== null &&
    currentIssueNumber !== null &&
    issue.projectId === currentProjectId &&
    issue.number === currentIssueNumber;

  const candidates = assignedIssues.filter((issue) => !isCurrent(issue));
  if (candidates.length === 0) return null;

  const unreadCandidates = candidates.filter((issue) => issue.isUnread);
  if (unreadCandidates.length > 0) {
    unreadCandidates.sort((a, b) => {
      const aCurrent = a.projectId === currentProjectId ? 0 : 1;
      const bCurrent = b.projectId === currentProjectId ? 0 : 1;
      if (aCurrent !== bCurrent) return aCurrent - bCurrent;
      if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
      return b.number - a.number;
    });
    return unreadCandidates[0];
  }

  const projectOrder = new Map<string, number>();
  projects.forEach((p, idx) => {
    if (!projectOrder.has(p.id)) projectOrder.set(p.id, idx);
  });

  const ring = [...assignedIssues].sort((a, b) => {
    const aProjRank = projectOrder.get(a.projectId) ?? Number.MAX_SAFE_INTEGER;
    const bProjRank = projectOrder.get(b.projectId) ?? Number.MAX_SAFE_INTEGER;
    if (aProjRank !== bProjRank) return aProjRank - bProjRank;
    if (a.projectId !== b.projectId) {
      return a.projectId.localeCompare(b.projectId);
    }
    if (b.updatedAt !== a.updatedAt) return b.updatedAt - a.updatedAt;
    return b.number - a.number;
  });

  const currentIdx = ring.findIndex(isCurrent);
  if (currentIdx >= 0) {
    return ring[(currentIdx + 1) % ring.length];
  }

  const inCurrentProject =
    currentProjectId !== null
      ? ring.find((issue) => issue.projectId === currentProjectId)
      : undefined;
  return inCurrentProject ?? ring[0] ?? null;
};

export interface BuildPaletteOptionsInput {
  projects: ProjectSummary[];
  currentProjectId: string | null;
  currentProjectKilled: boolean;
  currentTab?: WorkspaceTab | null;
  crossProjectTab?: CrossProjectTab | null;
  tabIndicators?: Partial<
    Record<WorkspaceTab | CrossProjectTab, PaletteTabIndicator>
  >;
  recentProjectIds?: string[];
  nextAssignedIssue?: AssignedIssueSummary | null;
  isAssignedIssuesView?: boolean;
  rawInput: string;
  hasAttachments?: boolean;
}

/**
 * Builds the ordered list of options in the Ctrl+K / Cmd+K palette:
 * - Empty input: "Next issue assigned to me" first (shown disabled when no other open issue is
 *   assigned to the viewer), "All issues assigned to me" next (unless already on the cross-project
 *   hub), then other tabs in the current view, followed by other projects ordered by most recently
 *   visited and server order.
 * - Non-empty input matching tabs/commands/projects: best matches first so Enter acts right away,
 *   followed by sending the message to Claire (if current project is active).
 * - Non-empty input matching nothing (or multi-line): sending to Claire only.
 */
export const buildPaletteOptions = ({
  projects,
  currentProjectId,
  currentProjectKilled,
  currentTab = null,
  crossProjectTab = null,
  tabIndicators,
  recentProjectIds = [],
  nextAssignedIssue = null,
  isAssignedIssuesView = false,
  rawInput,
  hasAttachments = false,
}: BuildPaletteOptionsInput): PaletteOption[] => {
  const trimmed = rawInput.trim();
  const isMultiline = rawInput.includes("\n");
  const canSendWithAttachments =
    hasAttachments && currentProjectId !== null && !currentProjectKilled;
  const canSendToClaire =
    currentProjectId !== null &&
    !currentProjectKilled &&
    (trimmed.length > 0 || canSendWithAttachments);
  const activeProjectsCount = projects.filter((p) => p.status === "active").length;
  const canBroadcastAll =
    isAssignedIssuesView &&
    currentProjectId === null &&
    activeProjectsCount > 0 &&
    trimmed.length > 0;

  const recentRank = new Map<string, number>();
  recentProjectIds.forEach((id, idx) => {
    if (!recentRank.has(id)) recentRank.set(id, idx);
  });

  const matchedTabs: PaletteTabOption[] = isMultiline
    ? []
    : currentProjectId !== null && !isAssignedIssuesView && currentTab != null
      ? WORKSPACE_TAB_SPECS.filter((spec) => spec.tab !== currentTab)
          .map((spec, idx) => ({
            spec,
            idx,
            score: trimmed ? scoreTabMatch(spec, rawInput) : 1,
          }))
          .filter((entry) => entry.score > 0)
          .sort((a, b) =>
            b.score !== a.score ? b.score - a.score : a.idx - b.idx,
          )
          .map(({ spec, score }) => {
            const ind = tabIndicators?.[spec.tab];
            return {
              kind: "tab" as const,
              scope: "project" as const,
              tab: spec.tab,
              label: spec.label,
              badge: ind?.badge ?? null,
              hasNotificationDot: Boolean(ind?.hasNotificationDot),
              hasActiveDot: Boolean(ind?.hasActiveDot),
              score,
            };
          })
      : isAssignedIssuesView &&
          currentProjectId === null &&
          crossProjectTab != null
        ? CROSS_PROJECT_TAB_SPECS.filter(
            (spec) =>
              spec.tab !== crossProjectTab &&
              (spec.tab !== "projects" || projects.length > 0),
          )
            .map((spec, idx) => ({
              spec,
              idx,
              score: trimmed ? scoreTabMatch(spec, rawInput) : 1,
            }))
            .filter((entry) => entry.score > 0)
            .sort((a, b) =>
              b.score !== a.score ? b.score - a.score : a.idx - b.idx,
            )
            .map(({ spec, score }) => {
              const ind = tabIndicators?.[spec.tab];
              return {
                kind: "tab" as const,
                scope: "cross_project" as const,
                tab: spec.tab,
                label: spec.label,
                badge: ind?.badge ?? null,
                hasNotificationDot: Boolean(ind?.hasNotificationDot),
                hasActiveDot: Boolean(ind?.hasActiveDot),
                score,
              };
            })
        : [];

  const switchableProjects = projects.filter((p) => p.id !== currentProjectId);

  const matchedProjects: PaletteProjectOption[] = isMultiline
    ? []
    : switchableProjects
        .map((project, originalIndex) => ({
          project,
          originalIndex,
          score: trimmed ? scoreProjectMatch(project, rawInput) : 1,
          recent: recentRank.get(project.id) ?? Number.POSITIVE_INFINITY,
        }))
        .filter((entry) => entry.score > 0)
        .sort((a, b) => {
          if (b.score !== a.score) return b.score - a.score;
          if (a.recent !== b.recent) return a.recent - b.recent;
          return a.originalIndex - b.originalIndex;
        })
        .map(({ project, score }) => ({
          kind: "project" as const,
          project,
          score,
        }));

  const nextIssueScore = !isMultiline
    ? trimmed
      ? scoreNextIssueCommand(rawInput)
      : 1
    : 0;
  const nextIssueOption: PaletteNextIssueOption | null =
    nextIssueScore > 0
      ? {
          kind: "next_issue",
          issue: nextAssignedIssue,
          score: nextIssueScore,
          disabled: nextAssignedIssue === null,
        }
      : null;

  const allAssignedIssuesScore =
    !isAssignedIssuesView && !isMultiline
      ? trimmed
        ? scoreAllAssignedIssuesCommand(rawInput)
        : 1
      : 0;
  const allAssignedIssuesOption: PaletteAllAssignedIssuesOption | null =
    allAssignedIssuesScore > 0
      ? {
          kind: "all_assigned_issues",
          score: allAssignedIssuesScore,
        }
      : null;

  const claireOption: PaletteClaireOption | null = canSendToClaire
    ? { kind: "claire", prompt: trimmed }
    : null;
  const claireChatOption: PaletteClaireChatOption | null = canSendToClaire
    ? { kind: "claire_chat", prompt: trimmed }
    : null;
  const broadcastAllOption: PaletteBroadcastAllOption | null = canBroadcastAll
    ? { kind: "broadcast_all", prompt: trimmed, projectCount: activeProjectsCount }
    : null;

  if (!trimmed) {
    const ordered: PaletteOption[] = [];
    if (canSendWithAttachments && claireOption) {
      ordered.push(claireOption);
      if (claireChatOption) ordered.push(claireChatOption);
    }
    if (nextIssueOption) ordered.push(nextIssueOption);
    if (allAssignedIssuesOption) ordered.push(allAssignedIssuesOption);
    ordered.push(...matchedTabs);
    ordered.push(...matchedProjects);
    return ordered;
  }

  const matchedIssueCommands: Array<
    PaletteNextIssueOption | PaletteAllAssignedIssuesOption
  > = [];
  if (nextIssueOption) matchedIssueCommands.push(nextIssueOption);
  if (allAssignedIssuesOption) matchedIssueCommands.push(allAssignedIssuesOption);
  matchedIssueCommands.sort((a, b) => b.score - a.score);

  const ordered: PaletteOption[] = [];
  if (canSendWithAttachments && claireOption) {
    ordered.push(claireOption);
    if (claireChatOption) ordered.push(claireChatOption);
  }

  const groups: Array<{
    priority: number;
    topScore: number;
    items: PaletteOption[];
  }> = [];
  if (matchedTabs.length > 0) {
    groups.push({
      priority: 0,
      topScore: matchedTabs[0].score,
      items: matchedTabs,
    });
  }
  if (matchedIssueCommands.length > 0) {
    groups.push({
      priority: 1,
      topScore: matchedIssueCommands[0].score,
      items: matchedIssueCommands,
    });
  }
  if (matchedProjects.length > 0) {
    groups.push({
      priority: 2,
      topScore: matchedProjects[0].score,
      items: matchedProjects,
    });
  }
  groups.sort((a, b) =>
    b.topScore !== a.topScore ? b.topScore - a.topScore : a.priority - b.priority,
  );
  for (const group of groups) {
    ordered.push(...group.items);
  }

  if (!canSendWithAttachments && claireOption) {
    ordered.push(claireOption);
    if (claireChatOption) ordered.push(claireChatOption);
  }
  if (broadcastAllOption) ordered.push(broadcastAllOption);
  return ordered;
};

export const formatAssignedIssuesLeftLabel = (count: number): string => {
  const safeCount = Number.isFinite(count) ? Math.max(0, Math.floor(count)) : 0;
  return `${safeCount} left`;
};

export const pushRecentProjectId = (
  recentProjectIds: string[],
  previousProjectId: string | null,
  nextProjectId: string | null,
): string[] => {
  if (!previousProjectId || !nextProjectId || previousProjectId === nextProjectId) {
    return recentProjectIds;
  }
  return [
    previousProjectId,
    ...recentProjectIds.filter(
      (id) => id !== previousProjectId && id !== nextProjectId,
    ),
  ];
};
