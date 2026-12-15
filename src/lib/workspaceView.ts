export type AuthState = "loading" | "anon" | "authed";

export type AppViewState =
  | "loading"
  | "login"
  | "assigned_issues"
  | "workspace_loading"
  | "workspace_error"
  | "workspace_empty"
  | "workspace";

export interface AppViewInput {
  authState: AuthState;
  projectsLoaded: boolean;
  projectsCount: number;
  projectsError: string | null;
  selectedId: string | null;
  loadedProjectId: string | null;
  detailError: string | null;
  isAssignedIssuesView?: boolean;
}

export const resolveAppView = ({
  authState,
  projectsLoaded,
  projectsCount,
  projectsError,
  selectedId,
  loadedProjectId,
  detailError,
  isAssignedIssuesView = false,
}: AppViewInput): AppViewState => {
  if (authState === "loading") return "loading";
  if (authState === "anon") return "login";

  if (!projectsLoaded) return "loading";

  if (projectsError && projectsCount === 0) return "workspace_error";

  if (isAssignedIssuesView) return "assigned_issues";

  if (projectsCount === 0) return "workspace_empty";

  if (selectedId) {
    if (loadedProjectId === selectedId) return "workspace";
    if (detailError) return "workspace_error";
    return loadedProjectId === null ? "loading" : "workspace_loading";
  }

  return loadedProjectId === null ? "loading" : "workspace_loading";
};
