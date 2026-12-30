export type WorkspaceTab = "doc" | "chat" | "issues" | "vault" | "events";

export const HIGHLIGHTS_FEED_PATH = "/highlights";

export const isHighlightsFeedPath = (pathname: string): boolean =>
  pathname.replace(/\/+$/, "") === HIGHLIGHTS_FEED_PATH;

export const LANDING_PAGE_PATH = "/home";

export const isLandingPagePath = (pathname: string): boolean =>
  pathname.replace(/\/+$/, "") === LANDING_PAGE_PATH;

export const HOW_IT_WORKS_PATH = "/how-it-works";

export const isHowItWorksPath = (pathname: string): boolean =>
  pathname.replace(/\/+$/, "") === HOW_IT_WORKS_PATH;

export type SignInPlanIntent = "free" | "pro";

export const SIGN_IN_HASH = "#sign-in";
export const SIGN_IN_PATH = `/${SIGN_IN_HASH}`;

export const buildSignInPath = (opts?: {
  basePath?: string;
  plan?: SignInPlanIntent | null;
}): string => {
  const rawBase = (opts?.basePath ?? "/").trim() || "/";
  const base = rawBase === "/" ? "/" : rawBase.replace(/\/+$/, "");
  const query = opts?.plan === "pro" ? "?plan=pro" : "";
  return `${base}${query}${SIGN_IN_HASH}`;
};

export interface ParsedSignInIntent {
  focusSignIn: boolean;
  plan: SignInPlanIntent | null;
}

export const parseSignInIntent = (
  search = "",
  hash = "",
): ParsedSignInIntent => {
  const params = new URLSearchParams(search);
  const rawPlan = params.get("plan")?.trim().toLowerCase();
  const plan: SignInPlanIntent | null =
    rawPlan === "pro" ? "pro" : rawPlan === "free" ? "free" : null;
  const focusSignIn = hash.trim().toLowerCase() === SIGN_IN_HASH;
  return { focusSignIn, plan };
};

export const resolvePostAuthNextPath = (
  pathname: string,
  search = "",
  hash = "",
): string | undefined => {
  const params = new URLSearchParams(search);
  params.delete("auth_error");
  params.delete("plan");
  const qs = params.toString();
  const cleanPath = pathname.replace(/\/+$/, "") || "/";
  if (
    isBlogPath(cleanPath) ||
    isHowItWorksPath(cleanPath) ||
    isLandingPagePath(cleanPath)
  ) {
    return undefined;
  }
  if (cleanPath === "/" && !qs) {
    return undefined;
  }
  return `${pathname}${qs ? `?${qs}` : ""}${hash}`;
};

export const BLOG_PATH = "/blog";

export const isBlogPath = (pathname: string): boolean => {
  const clean = pathname.replace(/\/+$/, "");
  return clean === BLOG_PATH || clean.startsWith(`${BLOG_PATH}/`);
};

export const parseBlogSlug = (pathname: string): string | null => {
  const clean = pathname.replace(/\/+$/, "");
  const match = clean.match(/^\/blog\/([a-z0-9-]+)$/i);
  return match ? match[1] : null;
};

export const buildBlogPostPath = (slug: string): string =>
  `${BLOG_PATH}/${encodeURIComponent(slug)}`;

export const ASSIGNED_ISSUES_PATH = "/issues";

export const isAssignedIssuesPath = (pathname: string): boolean =>
  pathname.replace(/\/+$/, "") === ASSIGNED_ISSUES_PATH;

export const SHARED_FILES_PATH = "/shared";

export const isSharedFilesPath = (pathname: string): boolean =>
  pathname.replace(/\/+$/, "") === SHARED_FILES_PATH;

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
  docPage?: string | null;
  docVersion?: number | null;
  eventId?: string | null;
}

const parsePositiveInt = (raw: string | null | undefined): number | null => {
  if (!raw || !/^\d+$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

export const parseRoute = (pathname: string, search = ""): ParsedRoute => {
  const cleanPath = pathname.replace(/\/+$/, "");
  const params = new URLSearchParams(search);

  const issueMatch = cleanPath.match(/^\/projects\/([^/]+)\/issues\/(\d+)$/);
  if (issueMatch) {
    const issueNumber = parsePositiveInt(issueMatch[2]);
    return {
      projectRef: decodeURIComponent(issueMatch[1]),
      tab: "issues",
      issueNumber,
      docPage: null,
      docVersion: null,
      eventId: null,
    };
  }

  const tabMatch = cleanPath.match(
    /^\/projects\/([^/]+)\/(dashboard|chat|highlights|state|doc|issues|vault|log)$/,
  );
  if (tabMatch) {
    const seg = tabMatch[2];
    const tab: WorkspaceTab =
      seg === "log"
        ? "events"
        : seg === "dashboard" ||
            seg === "highlights" ||
            seg === "state" ||
            seg === "doc"
          ? "doc"
          : (seg as WorkspaceTab);
    const docPage = tab === "doc" ? params.get("page")?.trim() || null : null;
    const docVersion =
      tab === "doc" ? parsePositiveInt(params.get("version")) : null;
    const rawEventId = tab === "events" ? params.get("event")?.trim() || null : null;
    return {
      projectRef: decodeURIComponent(tabMatch[1]),
      tab,
      issueNumber: null,
      docPage,
      docVersion,
      eventId: rawEventId,
    };
  }

  // Legacy /checks URLs gracefully land on the project document
  const legacyChecksMatch = cleanPath.match(/^\/projects\/([^/]+)\/checks$/);
  if (legacyChecksMatch) {
    return {
      projectRef: decodeURIComponent(legacyChecksMatch[1]),
      tab: "doc",
      issueNumber: null,
      docPage: null,
      docVersion: null,
      eventId: null,
    };
  }

  const projectMatch = cleanPath.match(/^\/projects\/([^/]+)$/);
  if (projectMatch) {
    return {
      projectRef: decodeURIComponent(projectMatch[1]),
      tab: "doc",
      issueNumber: null,
      docPage: null,
      docVersion: null,
      eventId: null,
    };
  }

  const projectRef = params.get("project")?.trim() || null;
  const issueNumber = parsePositiveInt(params.get("issue"));
  return {
    projectRef,
    tab: issueNumber != null ? "issues" : "doc",
    issueNumber,
    docPage: null,
    docVersion: null,
    eventId: null,
  };
};

export const buildProjectPath = (
  projectSlug: string,
  tab: WorkspaceTab = "doc",
  opts?: {
    docPage?: string | null;
    docVersion?: number | null;
    eventId?: string | null;
  },
): string => {
  const base = `/projects/${encodeURIComponent(projectSlug)}`;
  if (tab === "doc") {
    const qs = new URLSearchParams();
    if (opts?.docPage?.trim()) qs.set("page", opts.docPage.trim());
    if (opts?.docVersion != null) qs.set("version", String(opts.docVersion));
    const suffix = qs.toString();
    return suffix ? `${base}/state?${suffix}` : `${base}/state`;
  }
  if (tab === "events") {
    return opts?.eventId
      ? `${base}/log?event=${encodeURIComponent(opts.eventId)}`
      : `${base}/log`;
  }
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

export const buildLogEventUrl = (
  origin: string,
  projectSlug: string,
  eventId: string,
): string =>
  `${origin.replace(/\/+$/, "")}${buildProjectPath(projectSlug, "events", { eventId })}`;
