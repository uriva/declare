import { describe, expect, it } from "vitest";
import {
  ASSIGNED_ISSUES_PATH,
  BLOG_PATH,
  buildBlogPostPath,
  buildCommentHash,
  buildIssueCommentUrl,
  buildIssuePath,
  buildIssueUrl,
  buildLogEventUrl,
  buildProjectPath,
  buildPublicMovieUrl,
  buildSignInPath,
  HIGHLIGHTS_FEED_PATH,
  HOW_IT_WORKS_PATH,
  isAssignedIssuesPath,
  isBlogPath,
  isHighlightsFeedPath,
  isHowItWorksPath,
  isLandingPagePath,
  LANDING_PAGE_PATH,
  parseBlogSlug,
  parseCommentHash,
  parsePublicMovieToken,
  parseRoute,
  parseSignInIntent,
  resolvePostAuthNextPath,
  SIGN_IN_HASH,
  SIGN_IN_PATH,
} from "../src/lib/urls";

describe("project, tab, and issue deep-link URLs", () => {
  it("builds and parses project, tab, and issue paths", () => {
    const issuePath = buildIssuePath("acme-app", 12);
    expect(issuePath).toBe("/projects/acme-app/issues/12");
    expect(parseRoute(issuePath)).toEqual({
      projectRef: "acme-app",
      tab: "issues",
      issueNumber: 12,
      docPage: null,
      eventId: null,
    });

    expect(buildProjectPath("acme-app")).toBe("/projects/acme-app/state");
    expect(parseRoute("/projects/acme-app")).toEqual({
      projectRef: "acme-app",
      tab: "doc",
      issueNumber: null,
      docPage: null,
      eventId: null,
    });

    expect(buildProjectPath("acme-app", "feed")).toBe("/projects/acme-app/feed");
    expect(parseRoute("/projects/acme-app/feed")).toEqual({
      projectRef: "acme-app",
      tab: "feed",
      issueNumber: null,
      docPage: null,
      eventId: null,
    });
    expect(parseRoute("/projects/acme-app/highlights")).toEqual({
      projectRef: "acme-app",
      tab: "feed",
      issueNumber: null,
      docPage: null,
      eventId: null,
    });

    expect(buildProjectPath("acme-app", "doc")).toBe(
      "/projects/acme-app/state",
    );
    expect(parseRoute("/projects/acme-app/state")).toEqual({
      projectRef: "acme-app",
      tab: "doc",
      issueNumber: null,
      docPage: null,
      eventId: null,
    });
    expect(
      buildProjectPath("acme-app", "doc", { docPage: "goals" }),
    ).toBe("/projects/acme-app/state");
    expect(buildProjectPath("acme-app", "knowledge")).toBe(
      "/projects/acme-app/knowledge",
    );
    expect(
      buildProjectPath("acme-app", "knowledge", { docPage: "goals" }),
    ).toBe("/projects/acme-app/knowledge?page=goals");
    expect(parseRoute("/projects/acme-app/knowledge")).toEqual({
      projectRef: "acme-app",
      tab: "knowledge",
      issueNumber: null,
      docPage: null,
      eventId: null,
    });
    expect(parseRoute("/projects/acme-app/knowledge", "?page=goals")).toEqual({
      projectRef: "acme-app",
      tab: "knowledge",
      issueNumber: null,
      docPage: "goals",
      eventId: null,
    });
    expect(parseRoute("/projects/acme-app/state", "?page=goals")).toEqual({
      projectRef: "acme-app",
      tab: "knowledge",
      issueNumber: null,
      docPage: "goals",
      eventId: null,
    });
    expect(
      parseRoute("/projects/acme-app/state", "?page=goals&version=14"),
    ).toEqual({
      projectRef: "acme-app",
      tab: "knowledge",
      issueNumber: null,
      docPage: "goals",
      eventId: null,
    });
    expect(parseRoute("/projects/acme-app/state", "?version=14")).toEqual({
      projectRef: "acme-app",
      tab: "doc",
      issueNumber: null,
      docPage: null,
      eventId: null,
    });
    expect(parseRoute("/projects/acme-app/doc")).toEqual({
      projectRef: "acme-app",
      tab: "doc",
      issueNumber: null,
      docPage: null,
      eventId: null,
    });

    expect(parseRoute("/projects/acme-app/dashboard")).toEqual({
      projectRef: "acme-app",
      tab: "doc",
      issueNumber: null,
      docPage: null,
      eventId: null,
    });

    expect(buildProjectPath("acme-app", "chat")).toBe("/projects/acme-app/chat");
    expect(parseRoute("/projects/acme-app/chat")).toEqual({
      projectRef: "acme-app",
      tab: "chat",
      issueNumber: null,
      docPage: null,
      eventId: null,
    });

    expect(buildProjectPath("acme-app", "issues")).toBe(
      "/projects/acme-app/issues",
    );
    expect(parseRoute("/projects/acme-app/issues")).toEqual({
      projectRef: "acme-app",
      tab: "issues",
      issueNumber: null,
      docPage: null,
      eventId: null,
    });

    expect(buildProjectPath("acme-app", "events")).toBe(
      "/projects/acme-app/log",
    );
    expect(parseRoute("/projects/acme-app/log")).toEqual({
      projectRef: "acme-app",
      tab: "events",
      issueNumber: null,
      docPage: null,
      eventId: null,
    });
    expect(
      buildProjectPath("acme-app", "events", { eventId: "evt_abc" }),
    ).toBe("/projects/acme-app/log?event=evt_abc");
    expect(parseRoute("/projects/acme-app/log", "?event=evt_abc")).toEqual({
      projectRef: "acme-app",
      tab: "events",
      issueNumber: null,
      docPage: null,
      eventId: "evt_abc",
    });

    expect(parseRoute("/projects/acme-app/checks")).toEqual({
      projectRef: "acme-app",
      tab: "doc",
      issueNumber: null,
      docPage: null,
      eventId: null,
    });
  });

  it("builds full shareable issue and comment URLs", () => {
    expect(buildIssueUrl("https://declare.example.com/", "acme-app", 3)).toBe(
      "https://declare.example.com/projects/acme-app/issues/3",
    );
    expect(buildCommentHash("cmt_abc123")).toBe("#comment-cmt_abc123");
    expect(parseCommentHash("#comment-cmt_abc123")).toBe("cmt_abc123");
    expect(parseCommentHash("#other")).toBeNull();
    expect(
      buildIssueCommentUrl(
        "https://declare.example.com/",
        "acme-app",
        3,
        "cmt_abc123",
      ),
    ).toBe(
      "https://declare.example.com/projects/acme-app/issues/3#comment-cmt_abc123",
    );
    expect(
      buildLogEventUrl("https://declare.example.com/", "acme-app", "evt_abc123"),
    ).toBe("https://declare.example.com/projects/acme-app/log?event=evt_abc123");
  });

  it("parses query-string fallback links and ignores invalid numbers", () => {
    expect(parseRoute("/", "?project=prj_123&issue=7")).toEqual({
      projectRef: "prj_123",
      tab: "issues",
      issueNumber: 7,
      docPage: null,
      eventId: null,
    });
    expect(parseRoute("/", "?project=prj_123&issue=abc")).toEqual({
      projectRef: "prj_123",
      tab: "doc",
      issueNumber: null,
      docPage: null,
      eventId: null,
    });
    expect(parseRoute("/projects/acme-app/issues/0")).toEqual({
      projectRef: "acme-app",
      tab: "issues",
      issueNumber: null,
      docPage: null,
      eventId: null,
    });
  });

  it("recognizes the secondary how-it-works and blog page paths", () => {
    expect(isHowItWorksPath(HOW_IT_WORKS_PATH)).toBe(true);
    expect(isHowItWorksPath("/how-it-works/")).toBe(true);
    expect(isHowItWorksPath("/")).toBe(false);
    expect(isHowItWorksPath("/projects/acme-app")).toBe(false);

    expect(BLOG_PATH).toBe("/blog");
    expect(isBlogPath(BLOG_PATH)).toBe(true);
    expect(isBlogPath("/blog/")).toBe(true);
    expect(isBlogPath("/blog/from-26-agent-chats-to-declarative-control")).toBe(true);
    expect(parseBlogSlug("/blog")).toBeNull();
    expect(parseBlogSlug("/blog/")).toBeNull();
    expect(parseBlogSlug("/blog/from-26-agent-chats-to-declarative-control")).toBe(
      "from-26-agent-chats-to-declarative-control",
    );
    expect(parseBlogSlug("/blog/from-26-agent-chats-to-declarative-control/")).toBe(
      "from-26-agent-chats-to-declarative-control",
    );
    expect(buildBlogPostPath("from-26-agent-chats-to-declarative-control")).toBe(
      "/blog/from-26-agent-chats-to-declarative-control",
    );
    expect(isBlogPath("/")).toBe(false);
    expect(isBlogPath("/blogger")).toBe(false);
    expect(isBlogPath("/projects/acme-app")).toBe(false);
  });

  it("recognizes the landing page path", () => {
    expect(LANDING_PAGE_PATH).toBe("/home");
    expect(isLandingPagePath(LANDING_PAGE_PATH)).toBe(true);
    expect(isLandingPagePath("/home/")).toBe(true);
    expect(isLandingPagePath("/")).toBe(false);
    expect(isLandingPagePath("/projects/acme-app")).toBe(false);
  });

  it("recognizes the cross-project highlights and assigned issues page paths", () => {
    expect(HIGHLIGHTS_FEED_PATH).toBe("/highlights");
    expect(isHighlightsFeedPath("/highlights")).toBe(true);
    expect(isHighlightsFeedPath("/highlights/")).toBe(true);
    expect(isHighlightsFeedPath("/")).toBe(false);
    expect(isHighlightsFeedPath("/projects/acme-app")).toBe(false);

    expect(ASSIGNED_ISSUES_PATH).toBe("/issues");
    expect(isAssignedIssuesPath("/issues")).toBe(true);
    expect(isAssignedIssuesPath("/issues/")).toBe(true);
    expect(isAssignedIssuesPath("/")).toBe(false);
    expect(isAssignedIssuesPath("/projects/acme-app/issues")).toBe(false);
    expect(isAssignedIssuesPath("/issues/12")).toBe(false);
  });

  it("builds and parses sign-in CTA paths, plan intent, and post-auth next paths", () => {
    expect(SIGN_IN_HASH).toBe("#sign-in");
    expect(SIGN_IN_PATH).toBe("/#sign-in");
    expect(buildSignInPath()).toBe("/#sign-in");
    expect(buildSignInPath({ plan: "free" })).toBe("/#sign-in");
    expect(buildSignInPath({ plan: "pro" })).toBe("/?plan=pro#sign-in");
    expect(buildSignInPath({ basePath: "/home", plan: "pro" })).toBe(
      "/home?plan=pro#sign-in",
    );
    expect(buildSignInPath({ basePath: "/home/" })).toBe("/home#sign-in");

    expect(parseSignInIntent("", "#sign-in")).toEqual({
      focusSignIn: true,
      plan: null,
    });
    expect(parseSignInIntent("?plan=pro", "#sign-in")).toEqual({
      focusSignIn: true,
      plan: "pro",
    });
    expect(parseSignInIntent("?plan=PRO", "#SIGN-IN")).toEqual({
      focusSignIn: true,
      plan: "pro",
    });
    expect(parseSignInIntent("?plan=free", "#pricing")).toEqual({
      focusSignIn: false,
      plan: "free",
    });
    expect(parseSignInIntent("?plan=unknown", "")).toEqual({
      focusSignIn: false,
      plan: null,
    });

    expect(resolvePostAuthNextPath("/", "", "")).toBeUndefined();
    expect(resolvePostAuthNextPath("/", "", "#sign-in")).toBeUndefined();
    expect(
      resolvePostAuthNextPath("/", "?plan=pro", "#sign-in"),
    ).toBeUndefined();
    expect(
      resolvePostAuthNextPath("/", "?auth_error=expired", "#sign-in"),
    ).toBeUndefined();
    expect(resolvePostAuthNextPath("/how-it-works", "", "")).toBeUndefined();
    expect(resolvePostAuthNextPath("/home", "", "#sign-in")).toBeUndefined();
    expect(resolvePostAuthNextPath("/blog/some-post", "", "")).toBeUndefined();
    expect(resolvePostAuthNextPath("/", "?project=prj_1&issue=7", "")).toBe(
      "/?project=prj_1&issue=7",
    );
    expect(
      resolvePostAuthNextPath("/projects/acme/issues/4", "", "#comment-cmt_1"),
    ).toBe("/projects/acme/issues/4#comment-cmt_1");
  });

  it("builds and parses public shared movie links", () => {
    expect(buildPublicMovieUrl("abcDEF123456_-", "https://declare.example.com/")).toBe(
      "https://declare.example.com/m/abcDEF123456_-",
    );
    expect(parsePublicMovieToken("/m/abcDEF123456_-")).toBe("abcDEF123456_-");
    expect(parsePublicMovieToken("/m/abcDEF123456_-/")).toBe("abcDEF123456_-");
    expect(parsePublicMovieToken("/m/short")).toBeNull();
    expect(parsePublicMovieToken("/m/bad/extra")).toBeNull();
    expect(parsePublicMovieToken("/projects/acme-app")).toBeNull();
  });
});
