export type WorkspaceTab = "highlights" | "doc" | "issues" | "vault" | "events";

export const HIGHLIGHTS_FEED_PATH = "/highlights";

export const isHighlightsFeedPath = (pathname: string): boolean =>
  pathname.replace(/\/+$/, "") === HIGHLIGHTS_FEED_PATH;

export const HOW_IT_WORKS_PATH = "/how-it-works";

export const isHowItWorksPath = (pathname: string): boolean =>
  pathname.replace(/\/+$/, "") === HOW_IT_WORKS_PATH;

export const ASSIGNED_ISSUES_PATH = "/issues";

export const isAssignedIssuesPath = (pathname: string): boolean =>
  pathname.replace(/\/+$/, "") === ASSIGNED_ISSUES_PATH;

export const parsePublicMovieToken = (pathname: string): string | null => {
  const clean = pathname.replace(/\/+$/, "");
  const match = clean.match(/^\/m\/([A-Za-z0-9_-]{8,128})$/);
  return match ? match[1] : null;
};

export const buildPublicMovieUrl = (
  token: string,
  origin?: string,
): string => {
  const base =
    origin ?? (typeof window !== "undefined" ? window.location.origin : "");
  return `${base.replace(/\/+$/, "")}/m/${encodeURIComponent(token)}`;
};

export interface ParsedRoute {
  projectRef: string | null;
  tab: WorkspaceTab;
  issueNumber: number | null;
}

const parsePositiveInt = (raw: string | null | undefined): number | null => {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

export const parseRoute = (pathname: string, search = ""): ParsedRoute => {
  const cleanPath = pathname.replace(/\/+$/, "");

  const issueMatch = cleanPath.match(/^\/projects\/([^/]+)\/issues\/(\d+)$/);
  if (issueMatch) {
    const issueNumber = parsePositiveInt(issueMatch[2]);
    return {
      projectRef: decodeURIComponent(issueMatch[1]),
      tab: "issues",
      issueNumber,
    };
  }

  const tabMatch = cleanPath.match(
    /^\/projects\/([^/]+)\/(highlights|state|doc|issues|vault|log)$/,
  );
  if (tabMatch) {
    const seg = tabMatch[2];
    const tab: WorkspaceTab =
      seg === "log"
        ? "events"
        : seg === "state" || seg === "doc"
          ? "doc"
          : (seg as WorkspaceTab);
    return {
      projectRef: decodeURIComponent(tabMatch[1]),
      tab,
      issueNumber: null,
    };
  }

  // Legacy /checks URLs gracefully land on the project document
  const legacyChecksMatch = cleanPath.match(/^\/projects\/([^/]+)\/checks$/);
  if (legacyChecksMatch) {
    return {
      projectRef: decodeURIComponent(legacyChecksMatch[1]),
      tab: "doc",
      issueNumber: null,
    };
  }

  const projectMatch = cleanPath.match(/^\/projects\/([^/]+)$/);
  if (projectMatch) {
    return {
      projectRef: decodeURIComponent(projectMatch[1]),
      tab: "highlights",
      issueNumber: null,
    };
  }

  const params = new URLSearchParams(search);
  const projectRef = params.get("project")?.trim() || null;
  const issueNumber = parsePositiveInt(params.get("issue"));
  return {
    projectRef,
    tab: issueNumber != null ? "issues" : "highlights",
    issueNumber,
  };
};

export const buildProjectPath = (
  projectSlug: string,
  tab: WorkspaceTab = "highlights",
): string => {
  const base = `/projects/${encodeURIComponent(projectSlug)}`;
  if (tab === "highlights") return base;
  if (tab === "doc") return `${base}/state`;
  if (tab === "events") return `${base}/log`;
  return `${base}/${tab}`;
};

export const buildIssuePath = (projectSlug: string, issueNumber: number): string =>
  `/projects/${encodeURIComponent(projectSlug)}/issues/${issueNumber}`;

export const buildIssueUrl = (
  origin: string,
  projectSlug: string,
  issueNumber: number,
): string => `${origin.replace(/\/+$/, "")}${buildIssuePath(projectSlug, issueNumber)}`;

export const buildCommentHash = (commentId: string): string =>
  `#comment-${encodeURIComponent(commentId)}`;

export const parseCommentHash = (hash: string): string | null => {
  const match = hash.match(/^#comment-(.+)$/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
};

export const buildIssueCommentUrl = (
  origin: string,
  projectSlug: string,
  issueNumber: number,
  commentId: string,
): string =>
  `${buildIssueUrl(origin, projectSlug, issueNumber)}${buildCommentHash(commentId)}`;
