import type { AgentRun, Issue, LedgerEvent, ProjectLock } from "../types";

export const CLAIRE_RUN_STALE_MS = 15 * 60 * 1000;
export const WORKER_RUN_STALE_MS = 20 * 60 * 1000;

export interface ActiveIssueWork {
  source: "lock" | "run";
  agentName: string;
  note: string | null;
  startedAt: number;
  updatedAt: number;
  expiresAt: number | null;
}

export const isRunActive = (
  run: Pick<AgentRun, "status" | "role" | "startedAt" | "updatedAt">,
  now: number = Date.now(),
): boolean => {
  if (run.status !== "running") return false;
  const lastActivityAt = Math.max(run.updatedAt || 0, run.startedAt || 0);
  if (lastActivityAt <= 0) return false;
  const maxAge =
    run.role === "worker" ? WORKER_RUN_STALE_MS : CLAIRE_RUN_STALE_MS;
  return now - lastActivityAt < maxAge;
};

export const hasLiveAgentActivity = (
  runs: readonly Pick<AgentRun, "status" | "role" | "startedAt" | "updatedAt">[],
  locks: readonly Pick<ProjectLock, "expiresAt">[],
  hasConnectedWatcher: boolean,
  now: number = Date.now(),
): boolean => {
  if (!hasConnectedWatcher) return false;
  return (
    runs.some((r) => isRunActive(r, now)) ||
    locks.some((l) => l.expiresAt > now)
  );
};

export const getActiveIssueRun = (
  runs: AgentRun[],
  issue: Pick<Issue, "id" | "status" | "assigneeType" | "nextWakeAt">,
  now: number = Date.now(),
): AgentRun | null => {
  if (issue.status !== "open") return null;
  if (issue.assigneeType !== "bot") return null;
  if (issue.nextWakeAt != null && issue.nextWakeAt > now) return null;

  let best: AgentRun | null = null;
  for (const run of runs) {
    if (run.issueId !== issue.id) continue;
    if (!isRunActive(run, now)) continue;
    if (!best || run.updatedAt > best.updatedAt) {
      best = run;
    }
  }
  return best;
};

const matchesScopeTarget = (scope: string, target: string): boolean =>
  scope === target ||
  scope.startsWith(`${target}:`) ||
  scope.startsWith(`${target}/`);

export const doesLockMatchIssue = (
  lock: Pick<ProjectLock, "scope" | "expiresAt">,
  issue: Pick<Issue, "id" | "number">,
  now: number = Date.now(),
): boolean => {
  if (lock.expiresAt <= now) return false;
  const scope = lock.scope.trim().toLowerCase();
  if (!scope) return false;
  const num = String(issue.number);
  if (
    matchesScopeTarget(scope, `issue:${num}`) ||
    matchesScopeTarget(scope, `issue:#${num}`) ||
    matchesScopeTarget(scope, `#${num}`)
  ) {
    return true;
  }
  const idLower = issue.id.trim().toLowerCase();
  if (idLower && matchesScopeTarget(scope, `issue:${idLower}`)) {
    return true;
  }
  return false;
};

export const getActiveIssueLock = (
  locks: readonly ProjectLock[],
  issue: Pick<Issue, "id" | "number" | "status">,
  now: number = Date.now(),
): ProjectLock | null => {
  if (issue.status !== "open" || locks.length === 0) return null;
  let best: ProjectLock | null = null;
  for (const lock of locks) {
    if (!doesLockMatchIssue(lock, issue, now)) continue;
    if (!best || lock.updatedAt > best.updatedAt) {
      best = lock;
    }
  }
  return best;
};

export const formatActiveIssueWorkNote = (
  note?: string | null,
): string | null => {
  const trimmed = (note ?? "").trim();
  if (!trimmed) return null;
  if (/^working on issue$/i.test(trimmed)) return null;
  return trimmed;
};

export const getActiveIssueWork = (
  runs: AgentRun[],
  locks: readonly ProjectLock[],
  issue: Pick<Issue, "id" | "number" | "status" | "assigneeType" | "nextWakeAt">,
  now: number = Date.now(),
): ActiveIssueWork | null => {
  if (issue.status !== "open") return null;
  const activeLock = getActiveIssueLock(locks, issue, now);
  const activeRun = getActiveIssueRun(runs, issue, now);

  if (activeLock) {
    const lockNote = formatActiveIssueWorkNote(activeLock.note);
    const runNote = formatActiveIssueWorkNote(activeRun?.currentStep);
    return {
      source: "lock",
      agentName: activeLock.owner || activeRun?.agentName || "claire",
      note: lockNote ?? runNote,
      startedAt: activeLock.acquiredAt,
      updatedAt: activeLock.updatedAt,
      expiresAt: activeLock.expiresAt,
    };
  }

  if (activeRun) {
    return {
      source: "run",
      agentName: activeRun.agentName || "claire",
      note: formatActiveIssueWorkNote(activeRun.currentStep),
      startedAt: activeRun.startedAt,
      updatedAt: activeRun.updatedAt,
      expiresAt: null,
    };
  }

  return null;
};

export const formatRunAgentLabel = (
  run: Pick<AgentRun, "agentName" | "role" | "issueNumber">,
): string =>
  run.issueNumber != null ? `${run.agentName} #${run.issueNumber}` : run.agentName;

export const parseIssueNumberFromLockScope = (scope: string): number | null => {
  const match = scope.trim().match(/^(?:issue:#?|#)(\d+)(?:$|:|\/)/i);
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : null;
};

export const extractEventIssueNumber = (
  event: Pick<LedgerEvent, "targetType" | "metadata" | "summary">,
): number | null => {
  const meta = event.metadata;
  if (meta && typeof meta === "object") {
    const raw =
      (meta as Record<string, unknown>).issueNumber ??
      (event.targetType === "issue"
        ? (meta as Record<string, unknown>).number
        : undefined);
    const num = Number(raw);
    if (Number.isFinite(num) && num > 0) return Math.floor(num);
  }
  if (event.targetType === "issue") {
    const m = event.summary.match(/#(\d+)\b/);
    if (m) {
      const num = Number(m[1]);
      if (Number.isFinite(num) && num > 0) return Math.floor(num);
    }
  }
  return null;
};

export const formatElapsedCompact = (ms: number): string => {
  const secs = Math.max(0, Math.floor(ms / 1000));
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  if (mins < 60) return `${mins}m ${secs % 60}s`;
  const hours = Math.floor(mins / 60);
  return `${hours}h ${mins % 60}m`;
};

export const formatRelativeAge = (
  timestamp: number,
  now: number = Date.now(),
): string => {
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 5) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
};

export interface LiveActivityItem {
  id: string;
  label: string;
  detail: string | null;
  startedAt: number;
  issueNumber: number | null;
}

export const buildLiveActivityItems = (
  runs: readonly AgentRun[],
  locks: readonly ProjectLock[],
  now: number = Date.now(),
): LiveActivityItem[] => {
  const activeRuns = runs.filter((r) => isRunActive(r, now));
  const activeLocks = locks.filter((l) => l.expiresAt > now);
  const items: LiveActivityItem[] = [];
  const coveredIssues = new Set<number>();

  for (const lock of activeLocks) {
    const issueNum = parseIssueNumberFromLockScope(lock.scope);
    const matchingRun =
      issueNum != null
        ? activeRuns.find((r) => r.issueNumber === issueNum)
        : undefined;
    if (issueNum != null) coveredIssues.add(issueNum);
    items.push({
      id: `lock:${lock.scope}`,
      label:
        issueNum != null
          ? `${lock.owner || "claire"} #${issueNum}`
          : `${lock.owner || "claire"} · ${lock.scope}`,
      detail:
        formatActiveIssueWorkNote(lock.note) ??
        formatActiveIssueWorkNote(matchingRun?.currentStep) ??
        null,
      startedAt: lock.acquiredAt,
      issueNumber: issueNum,
    });
  }

  for (const run of activeRuns) {
    if (run.issueNumber != null && coveredIssues.has(run.issueNumber)) {
      continue;
    }
    items.push({
      id: `run:${run.id}`,
      label: formatRunAgentLabel(run),
      detail: run.currentStep?.trim() || null,
      startedAt: run.startedAt,
      issueNumber: run.issueNumber ?? null,
    });
  }

  return items.sort((a, b) => a.startedAt - b.startedAt);
};
