import type { ProjectDetail } from "../types";

export interface ProjectDetailCacheEntry {
  detail: ProjectDetail;
  fetchedAt: number;
}

export type ProjectDetailCache = Map<string, ProjectDetailCacheEntry>;

export const DEFAULT_PREFETCH_TTL_MS = 15_000;

/**
 * Returns a cached ProjectDetail if it is safe to hydrate synchronously without
 * flashing a missing-issue state. When jumping to a specific issue number, only
 * returns the cached detail if that issue is already present in the cache.
 */
export const getUsableCachedDetail = (
  cache: ProjectDetailCache,
  projectId: string,
  requiredIssueNumber?: number | null,
): ProjectDetail | null => {
  const entry = cache.get(projectId);
  if (!entry) return null;
  if (
    requiredIssueNumber != null &&
    !entry.detail.issues.some((issue) => issue.number === requiredIssueNumber)
  ) {
    return null;
  }
  return entry.detail;
};

/**
 * Determines whether a target project should be prefetched in the background
 * so switching projects or jumping to the next assigned issue renders instantly.
 */
export const shouldPrefetchProject = (
  cache: ProjectDetailCache,
  projectId: string,
  requiredIssueNumber: number | null,
  now: number,
  ttlMs = DEFAULT_PREFETCH_TTL_MS,
): boolean => {
  const entry = cache.get(projectId);
  if (!entry) return true;
  if (
    requiredIssueNumber != null &&
    !entry.detail.issues.some((issue) => issue.number === requiredIssueNumber)
  ) {
    return true;
  }
  return now - entry.fetchedAt >= ttlMs;
};

/**
 * Applies a local optimistic update to a cached project detail while preserving
 * its original server `fetchedAt` timestamp so background revalidation still runs.
 */
export const updateCachedProjectDetail = (
  cache: ProjectDetailCache,
  projectId: string,
  updater: (detail: ProjectDetail) => ProjectDetail,
): void => {
  const entry = cache.get(projectId);
  if (!entry) return;
  const next = updater(entry.detail);
  if (next !== entry.detail) {
    cache.set(projectId, { detail: next, fetchedAt: entry.fetchedAt });
  }
};
