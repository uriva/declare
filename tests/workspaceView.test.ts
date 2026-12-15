import { describe, expect, it } from "vitest";
import { resolveAppView } from "../src/lib/workspaceView";

describe("resolveAppView", () => {
  it("shows a loading spinner during initial auth check", () => {
    expect(
      resolveAppView({
        authState: "loading",
        projectsLoaded: false,
        projectsCount: 0,
        projectsError: null,
        selectedId: null,
        loadedProjectId: null,
        detailError: null,
      }),
    ).toBe("loading");
  });

  it("shows login view when unauthenticated", () => {
    expect(
      resolveAppView({
        authState: "anon",
        projectsLoaded: false,
        projectsCount: 0,
        projectsError: null,
        selectedId: null,
        loadedProjectId: null,
        detailError: null,
      }),
    ).toBe("login");
  });

  it("stays on the loading spinner while deep-link projects and project detail are loading (never flashes landing/empty screen)", () => {
    // 1. Authenticated, project list still fetching
    expect(
      resolveAppView({
        authState: "authed",
        projectsLoaded: false,
        projectsCount: 0,
        projectsError: null,
        selectedId: null,
        loadedProjectId: null,
        detailError: null,
      }),
    ).toBe("loading");

    // 2. Project list loaded and deep-link project matched, detail still fetching
    expect(
      resolveAppView({
        authState: "authed",
        projectsLoaded: true,
        projectsCount: 3,
        projectsError: null,
        selectedId: "prj_beta",
        loadedProjectId: null,
        detailError: null,
      }),
    ).toBe("loading");

    // 3. Project detail arrived — render workspace straight into the deep-linked issue
    expect(
      resolveAppView({
        authState: "authed",
        projectsLoaded: true,
        projectsCount: 3,
        projectsError: null,
        selectedId: "prj_beta",
        loadedProjectId: "prj_beta",
        detailError: null,
      }),
    ).toBe("workspace");
  });

  it("shows empty state only after project list has loaded with zero projects and no error", () => {
    expect(
      resolveAppView({
        authState: "authed",
        projectsLoaded: true,
        projectsCount: 0,
        projectsError: null,
        selectedId: null,
        loadedProjectId: null,
        detailError: null,
      }),
    ).toBe("workspace_empty");
  });

  it("shows workspace spinner when switching from one loaded project to another", () => {
    expect(
      resolveAppView({
        authState: "authed",
        projectsLoaded: true,
        projectsCount: 2,
        projectsError: null,
        selectedId: "prj_b",
        loadedProjectId: "prj_a",
        detailError: null,
      }),
    ).toBe("workspace_loading");
  });

  it("shows workspace error instead of empty state when project list or detail fails", () => {
    expect(
      resolveAppView({
        authState: "authed",
        projectsLoaded: true,
        projectsCount: 0,
        projectsError: "Request failed (500)",
        selectedId: null,
        loadedProjectId: null,
        detailError: null,
      }),
    ).toBe("workspace_error");

    expect(
      resolveAppView({
        authState: "authed",
        projectsLoaded: true,
        projectsCount: 2,
        projectsError: null,
        selectedId: "prj_beta",
        loadedProjectId: null,
        detailError: "Project not found",
      }),
    ).toBe("workspace_error");
  });

  it("renders assigned_issues immediately once projects load without waiting for a project detail", () => {
    expect(
      resolveAppView({
        authState: "loading",
        projectsLoaded: false,
        projectsCount: 0,
        projectsError: null,
        selectedId: null,
        loadedProjectId: null,
        detailError: null,
        isAssignedIssuesView: true,
      }),
    ).toBe("loading");

    expect(
      resolveAppView({
        authState: "anon",
        projectsLoaded: false,
        projectsCount: 0,
        projectsError: null,
        selectedId: null,
        loadedProjectId: null,
        detailError: null,
        isAssignedIssuesView: true,
      }),
    ).toBe("login");

    expect(
      resolveAppView({
        authState: "authed",
        projectsLoaded: false,
        projectsCount: 0,
        projectsError: null,
        selectedId: null,
        loadedProjectId: null,
        detailError: null,
        isAssignedIssuesView: true,
      }),
    ).toBe("loading");

    expect(
      resolveAppView({
        authState: "authed",
        projectsLoaded: true,
        projectsCount: 3,
        projectsError: null,
        selectedId: "prj_a",
        loadedProjectId: null,
        detailError: null,
        isAssignedIssuesView: true,
      }),
    ).toBe("assigned_issues");

    expect(
      resolveAppView({
        authState: "authed",
        projectsLoaded: true,
        projectsCount: 0,
        projectsError: null,
        selectedId: null,
        loadedProjectId: null,
        detailError: null,
        isAssignedIssuesView: true,
      }),
    ).toBe("assigned_issues");

    expect(
      resolveAppView({
        authState: "authed",
        projectsLoaded: true,
        projectsCount: 0,
        projectsError: "Request failed (500)",
        selectedId: null,
        loadedProjectId: null,
        detailError: null,
        isAssignedIssuesView: true,
      }),
    ).toBe("workspace_error");
  });
});
