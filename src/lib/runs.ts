import type { AgentRun, Issue } from "../types";

export const CLAIRE_RUN_STALE_MS = 15 * 60 * 1000;
export const WORKER_RUN_STALE_MS = 20 * 60 * 1000;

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

export const formatRunAgentLabel = (
  run: Pick<AgentRun, "agentName" | "role" | "issueNumber">,
): string =>
  run.issueNumber != null ? `${run.agentName} #${run.issueNumber}` : run.agentName;
