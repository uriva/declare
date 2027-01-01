import type {
  AgentRun,
  Issue,
  LedgerEvent,
  ProjectAgent,
  ProjectLock,
} from "../types";

export const CLAIRE_RUN_STALE_MS = 15 * 60 * 1000;
export const WORKER_RUN_STALE_MS = 20 * 60 * 1000;

export interface ActiveIssueWork {
  source: "lock" | "run" | "agent";
  agentName: string;
  note: string | null;
  liveStep: string | null;
  doingLine: string;
  startedAt: number;
  updatedAt: number;
  expiresAt: number | null;
}

export interface LiveStatusLine {
  id: string;
  issueNumber: number | null;
  issueTitle: string | null;
  agentName: string;
  doingLine: string;
  startedAt: number;
  updatedAt: number;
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

export const isAgentActivelyWorking = (
  agent: Pick<ProjectAgent, "state" | "updatedAt" | "activityUpdatedAt">,
  now: number = Date.now(),
): boolean => {
  if (agent.state !== "working") return false;
  const lastActivityAt = Math.max(
    agent.activityUpdatedAt || 0,
    agent.updatedAt || 0,
  );
  if (lastActivityAt <= 0) return false;
  return now - lastActivityAt < WORKER_RUN_STALE_MS;
};

export const hasLiveAgentActivity = (
  runs: readonly Pick<AgentRun, "status" | "role" | "startedAt" | "updatedAt">[],
  locks: readonly Pick<ProjectLock, "expiresAt">[],
  hasConnectedWatcher: boolean,
  now: number = Date.now(),
  agents: readonly Pick<
    ProjectAgent,
    "state" | "updatedAt" | "activityUpdatedAt"
  >[] = [],
): boolean => {
  if (!hasConnectedWatcher) return false;
  return (
    runs.some((r) => isRunActive(r, now)) ||
    locks.some((l) => l.expiresAt > now) ||
    agents.some((a) => isAgentActivelyWorking(a, now))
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
  const trimmed = (note ?? "").replace(/\s+/g, " ").trim();
  if (!trimmed) return null;
  if (/^(?:working on issue|background worker running)$/i.test(trimmed)) {
    return null;
  }
  return trimmed;
};

export const formatAgentActivityText = (
  text?: string | null,
): string | null => {
  const trimmed = (text ?? "").replace(/\s+/g, " ").trim();
  if (!trimmed) return null;
  return trimmed;
};

const isGenericLiveStep = (text: string): boolean =>
  /^(?:starting|working|finishing|running command|running tool|processing tool result|working on issue|background worker running)(?:\.{3}|…)?$/i.test(
    text.trim(),
  );

const isAutoWakeStep = (text: string): boolean =>
  /^(?:picked up new issue|responding to reply|scheduled follow-up due|experiment evaluation due)$/i.test(
    text.trim(),
  );

const composeIssueDoingLine = (input: {
  note: string | null;
  noteUpdatedAt: number;
  noteIsAutoWake: boolean;
  liveStep: string | null;
  liveStepUpdatedAt: number;
}): string => {
  const note = input.note?.trim() || null;
  const live = input.liveStep?.trim() || null;

  if (note && live) {
    if (isGenericLiveStep(live)) return note;
    if (note.toLowerCase() === live.toLowerCase()) return note;
    if (input.noteIsAutoWake) return live;
    if (
      input.noteUpdatedAt > 0 &&
      input.liveStepUpdatedAt > 0 &&
      input.noteUpdatedAt > input.liveStepUpdatedAt + 1_500
    ) {
      return note;
    }
    return `${note} · ${live}`;
  }

  if (note) return note;
  if (live) return live;
  return "Working on this";
};

export const getActiveIssueAgent = (
  agents: readonly ProjectAgent[],
  issue: Pick<Issue, "number" | "status">,
  now: number = Date.now(),
): ProjectAgent | null => {
  if (issue.status !== "open" || agents.length === 0) return null;
  let best: ProjectAgent | null = null;
  let bestUpdated = 0;
  for (const agent of agents) {
    if (agent.issueNumber !== issue.number) continue;
    if (!isAgentActivelyWorking(agent, now)) continue;
    const updated = Math.max(agent.activityUpdatedAt || 0, agent.updatedAt || 0);
    if (!best || updated > bestUpdated) {
      best = agent;
      bestUpdated = updated;
    }
  }
  return best;
};

export const getActiveIssueWork = (
  runs: AgentRun[],
  locks: readonly ProjectLock[],
  issue: Pick<Issue, "id" | "number" | "status" | "assigneeType" | "nextWakeAt">,
  now: number = Date.now(),
  agents: readonly ProjectAgent[] = [],
): ActiveIssueWork | null => {
  if (issue.status !== "open") return null;
  const activeLock = getActiveIssueLock(locks, issue, now);
  const activeRun = getActiveIssueRun(runs, issue, now);
  const activeAgent = getActiveIssueAgent(agents, issue, now);

  if (!activeLock && !activeRun && !activeAgent) return null;

  const lockNote = formatActiveIssueWorkNote(activeLock?.note);
  const runNote = formatActiveIssueWorkNote(activeRun?.currentStep);
  const liveStep = formatAgentActivityText(activeAgent?.activityText);
  const liveStepUpdatedAt = activeAgent
    ? Math.max(activeAgent.activityUpdatedAt || 0, activeAgent.updatedAt || 0)
    : 0;

  let chosenNote: string | null = null;
  let chosenNoteUpdatedAt = 0;
  let chosenNoteIsAutoWake = false;

  if (lockNote && runNote) {
    if (!isAutoWakeStep(runNote) && activeRun!.updatedAt > activeLock!.updatedAt) {
      chosenNote = runNote;
      chosenNoteUpdatedAt = activeRun!.updatedAt;
      chosenNoteIsAutoWake = false;
    } else {
      chosenNote = lockNote;
      chosenNoteUpdatedAt = activeLock!.updatedAt;
      chosenNoteIsAutoWake = false;
    }
  } else if (lockNote) {
    chosenNote = lockNote;
    chosenNoteUpdatedAt = activeLock!.updatedAt;
  } else if (runNote) {
    chosenNote = runNote;
    chosenNoteUpdatedAt = activeRun!.updatedAt;
    chosenNoteIsAutoWake = isAutoWakeStep(runNote);
  }

  const doingLine = composeIssueDoingLine({
    note: chosenNote,
    noteUpdatedAt: chosenNoteUpdatedAt,
    noteIsAutoWake: chosenNoteIsAutoWake,
    liveStep,
    liveStepUpdatedAt,
  });

  const startedCandidates = [
    activeLock?.acquiredAt,
    activeRun?.startedAt,
    activeAgent?.activityUpdatedAt ?? activeAgent?.updatedAt,
  ].filter((t): t is number => typeof t === "number" && t > 0);
  const startedAt =
    startedCandidates.length > 0 ? Math.min(...startedCandidates) : now;
  const updatedAt = Math.max(
    activeLock?.updatedAt ?? 0,
    activeRun?.updatedAt ?? 0,
    liveStepUpdatedAt,
  );

  if (activeLock) {
    return {
      source: "lock",
      agentName: activeAgent?.name || activeLock.owner || activeRun?.agentName || "claire",
      note: chosenNote,
      liveStep,
      doingLine,
      startedAt,
      updatedAt: updatedAt || activeLock.updatedAt,
      expiresAt: activeLock.expiresAt,
    };
  }

  if (activeAgent) {
    return {
      source: "agent",
      agentName: activeAgent.name || "claire",
      note: chosenNote ?? liveStep,
      liveStep,
      doingLine,
      startedAt,
      updatedAt: updatedAt || liveStepUpdatedAt,
      expiresAt: null,
    };
  }

  return {
    source: "run",
    agentName: activeRun!.agentName || "claire",
    note: runNote,
    liveStep: null,
    doingLine,
    startedAt: activeRun!.startedAt,
    updatedAt: activeRun!.updatedAt,
    expiresAt: null,
  };
};

export const buildLiveStatusLines = (input: {
  issues: readonly Pick<
    Issue,
    "id" | "number" | "title" | "status" | "assigneeType" | "nextWakeAt"
  >[];
  runs: AgentRun[];
  locks: readonly ProjectLock[];
  agents?: readonly ProjectAgent[];
  now?: number;
}): LiveStatusLine[] => {
  const now = input.now ?? Date.now();
  const agents = input.agents ?? [];
  const issueLines: LiveStatusLine[] = [];
  const generalLines: LiveStatusLine[] = [];
  const coveredIssueNumbers = new Set<number>();
  const coveredAgentNames = new Set<string>();
  const issueStatusByNumber = new Map<number, Issue["status"]>();

  for (const issue of input.issues) {
    issueStatusByNumber.set(issue.number, issue.status);
    if (issue.status !== "open") continue;
    const work = getActiveIssueWork(
      input.runs,
      input.locks,
      issue,
      now,
      agents,
    );
    if (!work) continue;
    coveredIssueNumbers.add(issue.number);
    if (work.agentName) {
      coveredAgentNames.add(work.agentName.trim().toLowerCase());
    }
    for (const agent of agents) {
      if (
        agent.issueNumber === issue.number &&
        isAgentActivelyWorking(agent, now)
      ) {
        coveredAgentNames.add(agent.name.trim().toLowerCase());
      }
    }
    issueLines.push({
      id: `issue:${issue.number}`,
      issueNumber: issue.number,
      issueTitle: issue.title,
      agentName: work.agentName,
      doingLine: work.doingLine,
      startedAt: work.startedAt,
      updatedAt: work.updatedAt,
    });
  }

  for (const agent of agents) {
    if (!isAgentActivelyWorking(agent, now)) continue;
    const lowerName = agent.name.trim().toLowerCase();
    if (agent.issueNumber != null && coveredIssueNumbers.has(agent.issueNumber)) {
      continue;
    }
    if (
      agent.issueNumber != null &&
      issueStatusByNumber.has(agent.issueNumber) &&
      issueStatusByNumber.get(agent.issueNumber) !== "open"
    ) {
      continue;
    }
    if (agent.issueNumber == null && coveredAgentNames.has(lowerName)) {
      continue;
    }
    coveredAgentNames.add(lowerName);
    const ts = Math.max(agent.activityUpdatedAt || 0, agent.updatedAt || 0) || now;
    generalLines.push({
      id: `agent:${agent.name}`,
      issueNumber: agent.issueNumber ?? null,
      issueTitle: null,
      agentName: agent.name,
      doingLine: formatAgentActivityText(agent.activityText) ?? "Working",
      startedAt: ts,
      updatedAt: ts,
    });
  }

  for (const lock of input.locks) {
    if (lock.expiresAt <= now) continue;
    const issueNum = parseIssueNumberFromLockScope(lock.scope);
    if (issueNum != null) {
      if (coveredIssueNumbers.has(issueNum)) continue;
      if (
        issueStatusByNumber.has(issueNum) &&
        issueStatusByNumber.get(issueNum) !== "open"
      ) {
        continue;
      }
      coveredIssueNumbers.add(issueNum);
      if (lock.owner) coveredAgentNames.add(lock.owner.trim().toLowerCase());
      issueLines.push({
        id: `lock:${lock.scope}`,
        issueNumber: issueNum,
        issueTitle: null,
        agentName: lock.owner || "claire",
        doingLine: formatActiveIssueWorkNote(lock.note) ?? "Working on this",
        startedAt: lock.acquiredAt,
        updatedAt: lock.updatedAt,
      });
      continue;
    }
    if (lock.owner) coveredAgentNames.add(lock.owner.trim().toLowerCase());
    generalLines.push({
      id: `lock:${lock.scope}`,
      issueNumber: null,
      issueTitle: lock.scope,
      agentName: lock.owner || "claire",
      doingLine: formatActiveIssueWorkNote(lock.note) ?? "Working",
      startedAt: lock.acquiredAt,
      updatedAt: lock.updatedAt,
    });
  }

  for (const run of input.runs) {
    if (!isRunActive(run, now)) continue;
    if (run.issueNumber != null && coveredIssueNumbers.has(run.issueNumber)) {
      continue;
    }
    if (
      run.issueNumber != null &&
      issueStatusByNumber.has(run.issueNumber) &&
      issueStatusByNumber.get(run.issueNumber) !== "open"
    ) {
      continue;
    }
    const lowerName = (run.agentName || "claire").trim().toLowerCase();
    const isCoordRun =
      run.role === "claire" &&
      (coveredAgentNames.has("claire") ||
        coveredAgentNames.has("coordinator") ||
        coveredAgentNames.has(lowerName));
    if (isCoordRun) continue;
    coveredAgentNames.add(lowerName);
    generalLines.push({
      id: `run:${run.id}`,
      issueNumber: run.issueNumber ?? null,
      issueTitle: null,
      agentName: run.agentName || "claire",
      doingLine: formatAgentActivityText(run.currentStep) ?? "Working",
      startedAt: run.startedAt,
      updatedAt: run.updatedAt,
    });
  }

  issueLines.sort(
    (a, b) =>
      a.startedAt - b.startedAt ||
      (a.issueNumber ?? 0) - (b.issueNumber ?? 0),
  );
  generalLines.sort(
    (a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id),
  );

  return [...issueLines, ...generalLines];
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
