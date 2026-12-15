import type { DocVersion } from "../types";
import { diffLines } from "../../worker/lib/diff";
import { isAgentAuthor } from "./format";

export interface LiveClaireDiff {
  baseVersion: DocVersion;
  latestVersion: DocVersion;
  additions: number;
  removals: number;
}

export const isClaireAuthor = (author: string | null | undefined): boolean =>
  isAgentAuthor(author);

/**
 * Walks backwards from the latest Claire commit across a contiguous recent
 * editing burst to find the version immediately preceding Claire's edits.
 */
export const findRecentClaireEditBase = (
  versions: DocVersion[],
  now: number,
  windowMs = 5 * 60_000,
): DocVersion | null => {
  if (versions.length < 2) return null;
  const latest = versions[0];
  if (!isClaireAuthor(latest.author)) return null;
  if (now - latest.createdAt > windowMs) return null;

  let idx = 0;
  while (
    idx + 1 < versions.length &&
    isClaireAuthor(versions[idx].author) &&
    versions[idx].createdAt - versions[idx + 1].createdAt <= windowMs
  ) {
    idx += 1;
    if (!isClaireAuthor(versions[idx].author)) {
      return versions[idx];
    }
  }
  return versions[Math.min(idx, versions.length - 1)] ?? null;
};

export const resolveLiveClaireDiff = ({
  versions,
  baselineVersionNumber,
  dismissedAtVersion,
  isClaireActive,
  now,
}: {
  versions: DocVersion[];
  baselineVersionNumber: number | null;
  dismissedAtVersion: number | null;
  isClaireActive: boolean;
  now: number;
}): LiveClaireDiff | null => {
  if (versions.length < 2) return null;
  const latest = versions[0];
  if (!isClaireAuthor(latest.author)) return null;
  if (dismissedAtVersion != null && latest.version <= dismissedAtVersion) {
    return null;
  }

  let base: DocVersion | null = null;
  if (
    baselineVersionNumber != null &&
    baselineVersionNumber < latest.version
  ) {
    base =
      versions.find((v) => v.version === baselineVersionNumber) ??
      versions[1] ??
      null;
  } else if (isClaireActive) {
    base = findRecentClaireEditBase(versions, now);
  }

  if (!base || base.version >= latest.version) return null;

  const lines = diffLines(base.content, latest.content);
  let additions = 0;
  let removals = 0;
  for (const line of lines) {
    if (line.type === "add") additions += 1;
    else if (line.type === "remove") removals += 1;
  }
  if (additions === 0 && removals === 0) return null;

  return {
    baseVersion: base,
    latestVersion: latest,
    additions,
    removals,
  };
};
