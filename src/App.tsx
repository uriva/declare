import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  ArrowUpRight,
  Bell,
  BellOff,
  BellRing,
  BookOpen,
  CircleDot,
  CreditCard,
  Download,
  FileDown,
  Film,
  HelpCircle,
  Home,
  KeyRound,
  LayoutDashboard,
  Loader2,
  LogOut,
  MessageSquare,
  Moon,
  MoreHorizontal,
  Pause,
  Pencil,
  Play,
  Plus,
  Sparkles,
  Sun,
  Trash2,
  Users,
  X,
} from "lucide-react";
import { api, ApiError, isProjectLimitError } from "./api";
import { startBillingActivationPoll } from "./lib/billingPoll";
import {
  identifyAnalyticsUser,
  initAnalytics,
  resetAnalyticsUser,
  trackEvent,
  trackPageview,
} from "./lib/analytics";
import type {
  AssignedIssueSummary,
  BillingStatus,
  BoardMessage,
  CrossProjectLiveLine,
  ChatMessage,
  HighlightFeedItem,
  Issue,
  ProjectDetail,
  ProjectLiveDelta,
  ProjectSummary,
  SharedFile,
} from "./types";
import { formatUserHandle } from "./lib/format";
import { formatSnoozeUntil } from "./lib/snooze";
import {
  buildProjectHighlightsFeed,
  resolveHighlightClickTarget,
} from "./lib/highlightsFeed";
import {
  deriveStarterChatTitle,
  isAssignedToOwner,
  isInUserQueue,
  reconcileAssignedIssuesWithPendingAcknowledges,
  reconcileAssignedIssuesWithPendingSnoozes,
  reconcileDetailWithPendingAcknowledges,
  reconcileDetailWithPendingSnoozes,
  reconcileProjectsWithPendingAcknowledges,
  reconcileProjectsWithPendingSnoozes,
  type PendingIssueAcknowledge,
  type PendingIssueSnooze,
} from "./lib/issues";
import { formatRelativeAge, hasLiveAgentActivity, isRunActive } from "./lib/runs";
import {
  DEFAULT_PREFETCH_TTL_MS,
  getUsableCachedDetail,
  shouldPrefetchProject,
  updateCachedProjectDetail,
  type ProjectDetailCache,
} from "./lib/projectCache";
import {
  disablePushNotifications,
  enablePushNotifications,
  registerServiceWorker,
  syncAppBadge,
  syncExistingPushSubscription,
  syncFaviconDot,
  type BeforeInstallPromptEvent,
  type PushNotificationState,
} from "./lib/pwa";
import { collectUpcomingWakeups } from "./lib/wakeup";
import {
  ASSIGNED_ISSUES_PATH,
  buildBlogPostPath,
  buildIssuePath,
  buildProjectPath,
  buildSignInPath,
  BLOG_PATH,
  HIGHLIGHTS_FEED_PATH,
  HOW_IT_WORKS_PATH,
  isAssignedIssuesPath,
  isBlogPath,
  isHighlightsFeedPath,
  isHowItWorksPath,
  isLandingPagePath,
  isSharedFilesPath,
  LANDING_PAGE_PATH,
  parseBlogSlug,
  parsePublicMovieToken,
  parseRoute,
  SHARED_FILES_PATH,
  type SignInPlanIntent,
  type WorkspaceTab,
} from "./lib/urls";
import { findBlogPostBySlug } from "./lib/blog";
import { groupUnreadIdsByProject } from "./lib/assignedIssues";
import { LoginView } from "./components/LoginView";
import { HowItWorksView } from "./components/HowItWorksView";
import { BlogView } from "./components/BlogView";
import { PublicMoviePage } from "./components/PublicMoviePage";
import {
  AssignedIssuesPage,
  type CrossProjectTab,
} from "./components/AssignedIssuesPage";
import { DocumentPane } from "./components/DocumentPane";
import { KnowledgePane } from "./components/KnowledgePane";
import { ProjectSwitcher } from "./components/ProjectSwitcher";
import { DocumentSideHighlights } from "./components/DocumentSideHighlights";
import { LiveActivityBadge } from "./components/LiveActivityBadge";
import { NextWakeupBadge } from "./components/NextWakeupBadge";
import { IssuesTab } from "./components/IssuesTab";
import { ChatTab } from "./components/ChatTab";
import { VaultTab } from "./components/VaultTab";
import { EventLogTab, type EventLogSubView } from "./components/EventLogTab";
import { NewProjectModal } from "./components/NewProjectModal";
import { RenameProjectModal } from "./components/RenameProjectModal";
import { CollaboratorsModal } from "./components/CollaboratorsModal";
import { ProjectMovieModal } from "./components/ProjectMovieModal";
import {
  OPTIMISTIC_COMMENT_ID_PREFIX,
  applyOptimisticReplyToDetail,
  applyOptimisticReplyToIssue,
  applyServerReplyToDetail,
  isOptimisticCommentId,
  reconcileAssignedIssuesWithPendingReplies,
  reconcileDetailWithPendingReplies,
  reconcileProjectsWithPendingReplies,
  rollbackOptimisticReplyInDetail,
  type IssueScrollToBottomTarget,
  type PendingIssueReply,
} from "./lib/comments";
import { CommandPaletteModal } from "./components/CommandPaletteModal";
import { BillingModal } from "./components/BillingModal";
import { OnboardingTour } from "./components/OnboardingTour";
import { isStarterDocContent } from "./lib/docGraph";
import {
  hasCompletedOnboardingTour,
  markOnboardingTourCompleted,
  shouldAutoStartOnboardingTour,
} from "./lib/onboardingTour";
import {
  mergeAssignedIssues,
  pickNextAssignedIssue,
  pushRecentProjectId,
  syncAssignedIssuesWithIssue,
} from "./lib/commandPalette";
import { resolveAppView, type AuthState } from "./lib/workspaceView";

const LoadingSpinner = ({ fullScreen = false }: { fullScreen?: boolean }) => (
  <div
    role="status"
    aria-label="Loading"
    className={
      fullScreen
        ? "min-h-screen flex items-center justify-center bg-white text-neutral-400 dark:bg-[#0a0a0a] dark:text-neutral-500"
        : "flex-1 flex items-center justify-center p-8 text-neutral-400 dark:text-neutral-500"
    }
  >
    <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
  </div>
);

const isMacPlatform = (): boolean =>
  typeof navigator !== "undefined" &&
  /Mac|iPod|iPhone|iPad/i.test(navigator.platform || navigator.userAgent);

type Theme = "light" | "dark";
const THEME_KEY = "declare-theme";

const getInitialTheme = (): Theme => {
  if (typeof window === "undefined") return "light";
  try {
    const saved = window.localStorage.getItem(THEME_KEY);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // ignore
  }
  if (document.documentElement.classList.contains("dark")) return "dark";
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches
    ? "dark"
    : "light";
};

export const App = () => {
  const initialRoute =
    typeof window !== "undefined"
      ? parseRoute(window.location.pathname, window.location.search)
      : {
          projectRef: null,
          tab: "doc" as WorkspaceTab,
          issueNumber: null,
          docPage: null,
          eventId: null,
        };

  const [publicMovieToken, setPublicMovieToken] = useState<string | null>(() =>
    typeof window !== "undefined"
      ? parsePublicMovieToken(window.location.pathname)
      : null,
  );
  const [isHowItWorks, setIsHowItWorks] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? isHowItWorksPath(window.location.pathname)
      : false,
  );
  const [isBlog, setIsBlog] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? isBlogPath(window.location.pathname)
      : false,
  );
  const [blogSlug, setBlogSlug] = useState<string | null>(() =>
    typeof window !== "undefined"
      ? parseBlogSlug(window.location.pathname)
      : null,
  );
  const [isLandingPage, setIsLandingPage] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? isLandingPagePath(window.location.pathname)
      : false,
  );
  const [isCrossProjectView, setIsCrossProjectView] = useState<boolean>(() =>
    typeof window !== "undefined"
      ? isHighlightsFeedPath(window.location.pathname) ||
        isAssignedIssuesPath(window.location.pathname) ||
        isSharedFilesPath(window.location.pathname)
      : false,
  );
  const [crossProjectTab, setCrossProjectTab] = useState<CrossProjectTab>(() =>
    typeof window !== "undefined" &&
    isAssignedIssuesPath(window.location.pathname)
      ? "issues"
      : typeof window !== "undefined" &&
          isSharedFilesPath(window.location.pathname)
        ? "shared"
        : "highlights",
  );
  const [sharedFiles, setSharedFiles] = useState<SharedFile[]>([]);
  const [sharedFilesLoading, setSharedFilesLoading] = useState(false);
  const [initialSharedFileId, setInitialSharedFileId] = useState<string | null>(
    null,
  );
  const isCrossProjectViewRef = useRef(isCrossProjectView);
  isCrossProjectViewRef.current = isCrossProjectView;
  const [unifiedFeedItems, setUnifiedFeedItems] = useState<HighlightFeedItem[]>(
    [],
  );
  const [unifiedFeedLimit, setUnifiedFeedLimit] = useState(60);
  const unifiedFeedLimitRef = useRef(60);
  unifiedFeedLimitRef.current = unifiedFeedLimit;
  const [unifiedFeedHasMore, setUnifiedFeedHasMore] = useState(false);
  const [unifiedFeedLoading, setUnifiedFeedLoading] = useState(false);
  const [unifiedFeedLoaded, setUnifiedFeedLoaded] = useState(false);
  const unifiedFeedLoadedRef = useRef(false);
  unifiedFeedLoadedRef.current = unifiedFeedLoaded;
  const [unifiedFeedLoadingMore, setUnifiedFeedLoadingMore] = useState(false);
  const [unifiedFeedError, setUnifiedFeedError] = useState<string | null>(null);
  const [seenHighlightMap, setSeenHighlightMap] = useState<
    Record<string, number>
  >({});
  const pendingHighlightSeenRef = useRef<
    Map<string, { seen: boolean; seq: number; at: number }>
  >(new Map());
  const highlightSeenSeqRef = useRef(0);
  const [crossProjectLiveActivity, setCrossProjectLiveActivity] = useState<
    CrossProjectLiveLine[]
  >([]);
  const [quotedChatHighlight, setQuotedChatHighlight] =
    useState<HighlightFeedItem | null>(null);
  const [selectedChatAgent, setSelectedChatAgent] = useState<string>("claire");
  const selectedChatAgentRef = useRef<string>("claire");
  selectedChatAgentRef.current = selectedChatAgent;
  const [theme, setTheme] = useState<Theme>(getInitialTheme);
  const [authState, setAuthState] = useState<AuthState>("loading");
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const userEmailRef = useRef<string | null>(null);
  userEmailRef.current = userEmail;
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [assignedIssues, setAssignedIssues] = useState<AssignedIssueSummary[]>(
    [],
  );
  const assignedIssuesRef = useRef<AssignedIssueSummary[]>([]);
  assignedIssuesRef.current = assignedIssues;
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(null);
  selectedIdRef.current = selectedId;
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(initialRoute.tab);
  const [selectedIssueNumber, setSelectedIssueNumber] = useState<number | null>(
    initialRoute.issueNumber,
  );
  const [selectedDocPage, setSelectedDocPage] = useState<string | null>(
    initialRoute.docPage ?? null,
  );
  const [selectedEventId, setSelectedEventId] = useState<string | null>(
    initialRoute.eventId ?? null,
  );
  const [logSubView, setLogSubView] = useState<EventLogSubView>("events");
  const [issuesTabNavNonce, setIssuesTabNavNonce] = useState(0);
  const pendingProjectRef = useRef<string | null>(initialRoute.projectRef);
  const [detail, setDetail] = useState<ProjectDetail | null>(null);
  const detailRef = useRef<ProjectDetail | null>(null);
  detailRef.current = detail;

  // Keep selected chat agent aligned when switching projects
  useEffect(() => {
    if (!detail || detail.project.id !== selectedId) return;
    const members = detail.agentMembers ?? [];
    if (members.length === 0) {
      if (selectedChatAgentRef.current !== "claire") {
        setSelectedChatAgent("claire");
        selectedChatAgentRef.current = "claire";
      }
      return;
    }
    const hasCurrent = members.some(
      (m) => m.handle.toLowerCase() === selectedChatAgentRef.current.toLowerCase(),
    );
    if (!hasCurrent) {
      const nextHandle = members[0].handle;
      setSelectedChatAgent(nextHandle);
      selectedChatAgentRef.current = nextHandle;
    }
  }, [detail?.project.id, detail?.agentMembers, selectedId]);
  const [detailError, setDetailError] = useState<string | null>(null);
  const refreshInFlightRef = useRef(false);
  const livePollInFlightRef = useRef(false);
  const liveEndpointUnsupportedRef = useRef(false);
  const detailCacheRef = useRef<ProjectDetailCache>(new Map());
  const prefetchInFlightRef = useRef<Set<string>>(new Set());
  const pendingRepliesRef = useRef<Map<string, PendingIssueReply>>(new Map());
  const pendingAcknowledgesRef = useRef<Map<string, PendingIssueAcknowledge>>(
    new Map(),
  );
  const pendingSnoozesRef = useRef<Map<string, PendingIssueSnooze>>(new Map());
  const optimisticReplySeqRef = useRef(0);
  const projectMutationVersionRef = useRef<Map<string, number>>(new Map());
  const projectsMutationVersionRef = useRef(0);
  const networkSeqRef = useRef(0);
  const latestAppliedProjectsSeqRef = useRef(0);
  const latestAppliedDetailSeqRef = useRef<Map<string, number>>(new Map());

  const bumpIssueMutationVersion = useCallback((projectId: string) => {
    projectMutationVersionRef.current.set(
      projectId,
      (projectMutationVersionRef.current.get(projectId) ?? 0) + 1,
    );
    projectsMutationVersionRef.current += 1;
  }, []);

  const adjustProjectUnreadCount = useCallback(
    (projectId: string, delta: number) => {
      if (delta === 0) return;
      setProjects((prev) =>
        prev.map((p) =>
          p.id === projectId
            ? { ...p, unreadIssuesCount: Math.max(0, p.unreadIssuesCount + delta) }
            : p,
        ),
      );
    },
    [],
  );

  const applyConfirmedIssueUpdate = useCallback(
    (
      targetProject: Pick<ProjectSummary, "id" | "slug" | "name" | "status">,
      serverIssue: Issue,
      opts?: { readAt?: number; prevIssue?: Issue | null },
    ) => {
      const prevAssignedItem =
        assignedIssuesRef.current.find((item) => item.id === serverIssue.id) ??
        null;
      const prevDetailIssue =
        opts?.prevIssue ??
        (detailRef.current?.project.id === targetProject.id
          ? detailRef.current.issues.find((i) => i.id === serverIssue.id)
          : detailCacheRef.current
              .get(targetProject.id)
              ?.detail.issues.find((i) => i.id === serverIssue.id)) ??
        null;
      const wasUnread = Boolean(
        prevAssignedItem?.isUnread || prevDetailIssue?.isUnread,
      );
      const syncedIssue: Issue = {
        ...serverIssue,
        ...(!serverIssue.authorModel && prevDetailIssue?.authorModel
          ? { authorModel: prevDetailIssue.authorModel }
          : {}),
        isUnread: false,
        isNotified: false,
        notifiedAt: null,
        notifiedCommentId: null,
        snoozedUntil: null,
        lastReadAt: Math.max(
          prevDetailIssue?.lastReadAt ?? 0,
          opts?.readAt ?? 0,
          serverIssue.updatedAt,
        ),
      };
      const applyUpdate = (d: ProjectDetail): ProjectDetail => ({
        ...d,
        issues: d.issues.map((i) =>
          i.id === syncedIssue.id ? syncedIssue : i,
        ),
      });
      setDetail((prev) =>
        prev && prev.project.id === targetProject.id ? applyUpdate(prev) : prev,
      );
      updateCachedProjectDetail(
        detailCacheRef.current,
        targetProject.id,
        applyUpdate,
      );
      setAssignedIssues((prev) =>
        syncAssignedIssuesWithIssue(
          prev,
          targetProject,
          syncedIssue,
          userEmailRef.current,
        ),
      );
      if (wasUnread) {
        adjustProjectUnreadCount(targetProject.id, -1);
      }
    },
    [adjustProjectUnreadCount],
  );
  const [showNewModal, setShowNewModal] = useState(false);
  const [showRenameModal, setShowRenameModal] = useState(false);
  const [showCollaboratorsModal, setShowCollaboratorsModal] = useState(false);
  const [showMovieModal, setShowMovieModal] = useState(false);
  const [showBillingModal, setShowBillingModal] = useState(false);
  const [billingModalReason, setBillingModalReason] = useState<string | null>(
    null,
  );
  const pendingBillingSuccessRef = useRef(false);
  const [billingStatus, setBillingStatus] = useState<BillingStatus | null>(null);
  const [billingLoading, setBillingLoading] = useState(false);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleteConfirmName, setDeleteConfirmName] = useState("");
  const [deletingProject, setDeletingProject] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [togglingPause, setTogglingPause] = useState(false);
  const [reconnectingWatcherProjectId, setReconnectingWatcherProjectId] =
    useState<string | null>(null);
  const reconnectingWatcherTimerRef = useRef<number | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [showCommandPalette, setShowCommandPalette] = useState(false);
  const [showTour, setShowTour] = useState(false);
  const tourAutoStartedRef = useRef(false);
  const [scrollIssueToBottomTarget, setScrollIssueToBottomTarget] =
    useState<IssueScrollToBottomTarget | null>(null);
  const scrollIssueToBottomNonceRef = useRef(0);
  const [recentProjectIds, setRecentProjectIds] = useState<string[]>([]);
  const prevSelectedIdRef = useRef<string | null>(null);
  const [showMobileMenu, setShowMobileMenu] = useState(false);
  const [mobileChromeHidden, setMobileChromeHidden] = useState(false);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const [pushState, setPushState] =
    useState<PushNotificationState>("unsupported");
  const [pushBusy, setPushBusy] = useState(false);
  const [downloadingData, setDownloadingData] = useState(false);
  const [installPrompt, setInstallPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const isMac = isMacPlatform();
  const shortcutLabel = isMac ? "⌘K" : "Ctrl K";

  // Track recently visited projects so Ctrl+K surfaces the previous project first
  useEffect(() => {
    const prev = prevSelectedIdRef.current;
    if (prev && selectedId && prev !== selectedId) {
      setRecentProjectIds((list) => pushRecentProjectId(list, prev, selectedId));
    }
    prevSelectedIdRef.current = selectedId;
  }, [selectedId]);

  // Reset mobile header auto-hide whenever leaving the Issues tab or switching projects
  useEffect(() => {
    setMobileChromeHidden(false);
  }, [activeTab, selectedId, isCrossProjectView]);

  // Global Cmd+K / Ctrl+K shortcut to switch projects or say something to Claire
  useEffect(() => {
    if (
      authState !== "authed" ||
      isHowItWorks ||
      isBlog ||
      isLandingPage ||
      publicMovieToken ||
      (!selectedId && projects.length === 0 && !isCrossProjectView)
    ) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setShowMobileMenu(false);
        setShowCommandPalette((open) => !open);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [authState, isHowItWorks, isBlog, isLandingPage, publicMovieToken, selectedId, projects.length, isCrossProjectView]);

  useEffect(() => {
    if (!showMobileMenu) return;
    const onPointerDown = (e: PointerEvent) => {
      if (
        mobileMenuRef.current &&
        !mobileMenuRef.current.contains(e.target as Node)
      ) {
        setShowMobileMenu(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setShowMobileMenu(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [showMobileMenu]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    document.documentElement.style.colorScheme = theme;
  }, [theme]);

  const toggleTheme = () => {
    const next: Theme = theme === "dark" ? "light" : "dark";
    setTheme(next);
    try {
      window.localStorage.setItem(THEME_KEY, next);
    } catch {
      // ignore
    }
  };

  const flash = useCallback((msg: string) => {
    setStatusNotice(msg);
    setTimeout(() => setStatusNotice(null), 2600);
  }, []);

  const checkAuth = useCallback(async () => {
    try {
      const res = await api.me();
      initAnalytics(res.analytics);
      if (res.authenticated && res.email) {
        identifyAnalyticsUser(res.email);
      }
      setAuthState(res.authenticated ? "authed" : "anon");
      setUserEmail(res.email ?? null);
    } catch {
      setAuthState("anon");
      setUserEmail(null);
    }
  }, []);

  useEffect(() => {
    if (publicMovieToken) {
      void api
        .me()
        .then((res) => {
          initAnalytics(res.analytics);
          if (res.authenticated && res.email) {
            identifyAnalyticsUser(res.email);
          }
        })
        .catch(() => {});
      return;
    }
    void checkAuth();
  }, [checkAuth, publicMovieToken]);

  const loadProjects = useCallback(async () => {
    const requestSeq = ++networkSeqRef.current;
    const startMutationVersion = projectsMutationVersionRef.current;
    const res = await api.listProjects();
    if (
      projectsMutationVersionRef.current !== startMutationVersion ||
      requestSeq < latestAppliedProjectsSeqRef.current
    ) {
      return;
    }
    latestAppliedProjectsSeqRef.current = requestSeq;
    const rawAssignedIssues = res.assignedIssues ?? [];
    const assignedAfterReply = reconcileAssignedIssuesWithPendingReplies(
      rawAssignedIssues,
      pendingRepliesRef.current.values(),
    );
    const projectsAfterReply = reconcileProjectsWithPendingReplies(
      res.projects,
      rawAssignedIssues,
      pendingRepliesRef.current.values(),
    );
    const assignedAfterAck = reconcileAssignedIssuesWithPendingAcknowledges(
      assignedAfterReply,
      pendingAcknowledgesRef.current.values(),
    );
    const projectsAfterAck = reconcileProjectsWithPendingAcknowledges(
      projectsAfterReply,
      assignedAfterReply,
      pendingAcknowledgesRef.current.values(),
    );
    let nextAssignedIssues = reconcileAssignedIssuesWithPendingSnoozes(
      assignedAfterAck,
      pendingSnoozesRef.current.values(),
    );
    if (userEmailRef.current) {
      for (const [projId, appliedDetailSeq] of latestAppliedDetailSeqRef.current.entries()) {
        if (appliedDetailSeq > requestSeq) {
          const cached = detailCacheRef.current.get(projId)?.detail;
          if (cached) {
            nextAssignedIssues = mergeAssignedIssues(
              nextAssignedIssues,
              cached,
              userEmailRef.current,
            );
          }
        }
      }
    }
    const nextProjects = reconcileProjectsWithPendingSnoozes(
      projectsAfterAck,
      assignedAfterAck,
      pendingSnoozesRef.current.values(),
    );
    const pendingRef = pendingProjectRef.current;
    const matchedPending = pendingRef
      ? nextProjects.find((p) => p.slug === pendingRef || p.id === pendingRef)
      : null;
    if (pendingRef) {
      pendingProjectRef.current = null;
    }
    setProjects(nextProjects);
    setAssignedIssues(nextAssignedIssues);
    setCrossProjectLiveActivity(res.liveActivity ?? []);
    setProjectsLoaded(true);
    setProjectsError(null);
    setSelectedId((prev) => {
      if (matchedPending) return matchedPending.id;
      if (prev && nextProjects.some((p) => p.id === prev)) {
        return prev;
      }
      return nextProjects[0]?.id ?? null;
    });
  }, []);

  const syncUrl = useCallback(
    (
      projectSlug: string | null,
      tab: WorkspaceTab,
      issueNumber: number | null,
      mode: "push" | "replace" = "push",
      extra?: {
        docPage?: string | null;
        eventId?: string | null;
      },
    ) => {
      if (typeof window === "undefined" || !projectSlug) return;
      const target =
        tab === "issues" && issueNumber != null
          ? buildIssuePath(projectSlug, issueNumber)
          : buildProjectPath(projectSlug, tab, extra);
      const current = `${window.location.pathname}${window.location.search}`;
      if (current === target) return;
      const preserveHash =
        mode === "replace" &&
        ((tab === "issues" && issueNumber != null) ||
          tab === "doc" ||
          tab === "knowledge")
          ? window.location.hash
          : "";
      const nextUrl = `${target}${preserveHash}`;
      if (mode === "push") {
        window.history.pushState(null, "", nextUrl);
      } else {
        window.history.replaceState(null, "", nextUrl);
      }
      trackPageview(target);
    },
    [],
  );

  const hydrateProjectFromCache = useCallback(
    (id: string, requiredIssueNumber?: number | null): boolean => {
      const cached = getUsableCachedDetail(
        detailCacheRef.current,
        id,
        requiredIssueNumber,
      );
      if (!cached) return false;
      setDetail(cached);
      return true;
    },
    [],
  );

  const mergeSeenHighlightEntries = useCallback(
    (entries: Record<string, number>) => {
      const keys = Object.keys(entries);
      if (keys.length === 0) return;
      setSeenHighlightMap((prev) => {
        let changed = false;
        let next = prev;
        for (const key of keys) {
          const ts = entries[key];
          if (typeof ts !== "number" || !Number.isFinite(ts) || ts <= 0) {
            continue;
          }
          if ((prev[key] ?? 0) < ts) {
            if (!changed) {
              next = { ...prev };
              changed = true;
            }
            next[key] = ts;
          }
        }
        return changed ? next : prev;
      });
    },
    [],
  );

  const loadUnifiedFeed = useCallback(
    async (
      limit = unifiedFeedLimitRef.current,
      opts?: { showSpinner?: boolean; loadingMore?: boolean },
    ) => {
      if (opts?.showSpinner) setUnifiedFeedLoading(true);
      if (opts?.loadingMore) setUnifiedFeedLoadingMore(true);
      try {
        const res = await api.listHighlightsFeed({ limit });
        const pending = pendingHighlightSeenRef.current;
        const now = Date.now();
        const reconciled =
          pending.size > 0
            ? res.items.map((item) => {
                const entry = pending.get(item.id);
                if (!entry) return item;
                if (
                  Boolean(item.isSeen) === entry.seen ||
                  now - entry.at > 15_000
                ) {
                  pending.delete(item.id);
                  return item;
                }
                return {
                  ...item,
                  isSeen: entry.seen,
                  seenAt: entry.seen ? (item.seenAt ?? now) : null,
                };
              })
            : res.items;
        const serverSeenEntries: Record<string, number> = {};
        for (const item of reconciled) {
          if (item.isSeen) {
            serverSeenEntries[item.id] = item.seenAt ?? now;
          }
        }
        mergeSeenHighlightEntries(serverSeenEntries);
        setUnifiedFeedItems(reconciled);
        setUnifiedFeedHasMore(res.hasMore);
        setUnifiedFeedError(null);
        setUnifiedFeedLoaded(true);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Failed to load highlights feed";
        setUnifiedFeedError(msg);
        setUnifiedFeedLoaded(true);
      } finally {
        if (opts?.showSpinner) setUnifiedFeedLoading(false);
        if (opts?.loadingMore) setUnifiedFeedLoadingMore(false);
      }
    },
    [mergeSeenHighlightEntries],
  );

  const handleMarkHighlightsSeen = useCallback(
    (items: Array<{ id: string; projectId: string }>) => {
      if (items.length === 0) return;
      const now = Date.now();
      const seq = ++highlightSeenSeqRef.current;
      const idSet = new Set<string>();
      const seenEntries: Record<string, number> = {};
      for (const entry of items) {
        idSet.add(entry.id);
        seenEntries[entry.id] = now;
        pendingHighlightSeenRef.current.set(entry.id, {
          seen: true,
          seq,
          at: now,
        });
      }
      mergeSeenHighlightEntries(seenEntries);
      setUnifiedFeedItems((prev) =>
        prev.map((item) =>
          idSet.has(item.id)
            ? { ...item, isSeen: true, seenAt: item.seenAt ?? now }
            : item,
        ),
      );
      void api
        .markHighlightsSeen(items)
        .then(() => {
          for (const id of idSet) {
            const cur = pendingHighlightSeenRef.current.get(id);
            if (cur && cur.seq === seq) {
              pendingHighlightSeenRef.current.delete(id);
            }
          }
        })
        .catch(() => {
          // keep optimistic seen state; next explicit interaction or poll reconciles
        });
    },
    [mergeSeenHighlightEntries],
  );

  const handleFlushHighlightsSeenKeepalive = useCallback(
    (items: Array<{ id: string; projectId: string }>) => {
      if (items.length === 0) return;
      const now = Date.now();
      const seq = ++highlightSeenSeqRef.current;
      const idSet = new Set<string>();
      const seenEntries: Record<string, number> = {};
      for (const entry of items) {
        idSet.add(entry.id);
        seenEntries[entry.id] = now;
        pendingHighlightSeenRef.current.set(entry.id, {
          seen: true,
          seq,
          at: now,
        });
      }
      mergeSeenHighlightEntries(seenEntries);
      setUnifiedFeedItems((prev) =>
        prev.map((item) =>
          idSet.has(item.id)
            ? { ...item, isSeen: true, seenAt: item.seenAt ?? now }
            : item,
        ),
      );
      api.markHighlightsSeenKeepalive(items);
    },
    [mergeSeenHighlightEntries],
  );

  // Support browser back/forward navigation across tabs, projects, issues, /highlights, /issues, /m/:token, and /how-it-works
  useEffect(() => {
    const onPopState = () => {
      trackPageview();
      setShowNewModal(false);
      setShowCollaboratorsModal(false);
      setShowMobileMenu(false);
      const nextMovieToken = parsePublicMovieToken(window.location.pathname);
      setPublicMovieToken(nextMovieToken);
      if (nextMovieToken) {
        setIsHowItWorks(false);
        setIsBlog(false);
        setIsLandingPage(false);
        setIsCrossProjectView(false);
        return;
      }
      if (isBlogPath(window.location.pathname)) {
        setIsBlog(true);
        setBlogSlug(parseBlogSlug(window.location.pathname));
        setIsHowItWorks(false);
        return;
      }
      setIsBlog(false);
      setBlogSlug(null);
      if (isHowItWorksPath(window.location.pathname)) {
        setIsHowItWorks(true);
        return;
      }
      setIsHowItWorks(false);
      if (isLandingPagePath(window.location.pathname)) {
        setIsLandingPage(true);
        return;
      }
      setIsLandingPage(false);
      if (isHighlightsFeedPath(window.location.pathname)) {
        setIsCrossProjectView(true);
        setCrossProjectTab("highlights");
        void loadProjects().catch(() => {});
        void loadUnifiedFeed(unifiedFeedLimitRef.current);
        return;
      }
      if (isAssignedIssuesPath(window.location.pathname)) {
        setIsCrossProjectView(true);
        setCrossProjectTab("issues");
        void loadProjects().catch(() => {});
        void loadUnifiedFeed(unifiedFeedLimitRef.current);
        return;
      }
      if (isSharedFilesPath(window.location.pathname)) {
        setIsCrossProjectView(true);
        setCrossProjectTab("shared");
        void loadProjects().catch(() => {});
        void loadSharedFiles();
        return;
      }
      setIsCrossProjectView(false);
      const route = parseRoute(window.location.pathname, window.location.search);
      if (route.projectRef) {
        const match = projects.find(
          (p) => p.slug === route.projectRef || p.id === route.projectRef,
        );
        if (match && match.id !== selectedId) {
          selectedIdRef.current = match.id;
          hydrateProjectFromCache(
            match.id,
            route.tab === "issues" ? route.issueNumber : null,
          );
          setSelectedId(match.id);
        }
      }
      setActiveTab(route.tab);
      setSelectedIssueNumber(route.issueNumber);
      setSelectedDocPage(route.docPage ?? null);
      setSelectedEventId(route.eventId ?? null);
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [projects, selectedId, hydrateProjectFromCache, loadProjects, loadUnifiedFeed]);

  // Normalize URL once active project loads
  useEffect(() => {
    if (
      publicMovieToken ||
      isHowItWorks ||
      isBlog ||
      isLandingPage ||
      isCrossProjectView ||
      authState !== "authed" ||
      !detail?.project ||
      detail.project.id !== selectedId
    ) {
      return;
    }
    syncUrl(detail.project.slug, activeTab, selectedIssueNumber, "replace", {
      docPage: activeTab === "knowledge" ? selectedDocPage : null,
      eventId: activeTab === "events" ? selectedEventId : null,
    });
  }, [
    publicMovieToken,
    isHowItWorks,
    isBlog,
    isLandingPage,
    isCrossProjectView,
    authState,
    detail?.project,
    selectedId,
    activeTab,
    selectedIssueNumber,
    selectedDocPage,
    selectedEventId,
    syncUrl,
  ]);

  const loadDetail = useCallback(
    async (id: string, _syncDraftIfClean = false) => {
      const requestSeq = ++networkSeqRef.current;
      const startMutationVersion =
        projectMutationVersionRef.current.get(id) ?? 0;
      const startProjectsMutationVersion = projectsMutationVersionRef.current;
      const rawData = await api.getProject(id);
      if (
        (projectMutationVersionRef.current.get(id) ?? 0) !==
          startMutationVersion ||
        requestSeq < (latestAppliedDetailSeqRef.current.get(id) ?? 0)
      ) {
        return;
      }
      latestAppliedDetailSeqRef.current.set(id, requestSeq);
      const data = reconcileDetailWithPendingSnoozes(
        reconcileDetailWithPendingAcknowledges(
          reconcileDetailWithPendingReplies(
            rawData,
            pendingRepliesRef.current.values(),
          ),
          pendingAcknowledgesRef.current.values(),
          userEmailRef.current,
        ),
        pendingSnoozesRef.current.values(),
      );
      detailCacheRef.current.set(id, { detail: data, fetchedAt: Date.now() });
      if (data.highlightReads && Object.keys(data.highlightReads).length > 0) {
        mergeSeenHighlightEntries(data.highlightReads);
      }
      if (
        userEmailRef.current &&
        projectsMutationVersionRef.current === startProjectsMutationVersion &&
        requestSeq >= latestAppliedProjectsSeqRef.current
      ) {
        setAssignedIssues((prev) =>
          mergeAssignedIssues(prev, data, userEmailRef.current),
        );
      }
      if (selectedIdRef.current && selectedIdRef.current !== id) {
        return;
      }
      setDetailError(null);
      setDetail(data);
    },
    [mergeSeenHighlightEntries],
  );

  const prefetchProjectDetail = useCallback(
    (
      id: string,
      requiredIssueNumber: number | null = null,
      ttlMs = DEFAULT_PREFETCH_TTL_MS,
    ) => {
      if (!id || (!isCrossProjectViewRef.current && id === selectedIdRef.current))
        return;
      if (prefetchInFlightRef.current.has(id)) return;
      if (
        !shouldPrefetchProject(
          detailCacheRef.current,
          id,
          requiredIssueNumber,
          Date.now(),
          ttlMs,
        )
      ) {
        return;
      }
      const startMutationVersion =
        projectMutationVersionRef.current.get(id) ?? 0;
      prefetchInFlightRef.current.add(id);
      void api
        .getProject(id)
        .then((rawData) => {
          if (
            (projectMutationVersionRef.current.get(id) ?? 0) !==
            startMutationVersion
          ) {
            return;
          }
          const data = reconcileDetailWithPendingSnoozes(
            reconcileDetailWithPendingAcknowledges(
              reconcileDetailWithPendingReplies(
                rawData,
                pendingRepliesRef.current.values(),
              ),
              pendingAcknowledgesRef.current.values(),
              userEmailRef.current,
            ),
            pendingSnoozesRef.current.values(),
          );
          detailCacheRef.current.set(id, { detail: data, fetchedAt: Date.now() });
        })
        .catch(() => {
          // ignore transient prefetch errors
        })
        .finally(() => {
          prefetchInFlightRef.current.delete(id);
        });
    },
    [],
  );

  const refreshActiveProject = useCallback(
    (id: string | null) => {
      if (!id || refreshInFlightRef.current) return;
      refreshInFlightRef.current = true;
      void Promise.all([loadDetail(id, true), loadProjects()])
        .catch(() => {
          // ignore transient background poll errors
        })
        .finally(() => {
          refreshInFlightRef.current = false;
        });
    },
    [loadDetail, loadProjects],
  );

  const pollProjectLive = useCallback(
    (id: string | null) => {
      if (!id || livePollInFlightRef.current || refreshInFlightRef.current) {
        return;
      }
      if (liveEndpointUnsupportedRef.current) {
        refreshActiveProject(id);
        return;
      }

      const currentDetail =
        detailRef.current && detailRef.current.project.id === id
          ? detailRef.current
          : null;
      const sinceEventId = currentDetail?.events[0]?.id ?? undefined;
      const currentLatestBoardSeq =
        currentDetail?.latestBoardSeq ??
        currentDetail?.boardMessages?.reduce(
          (maxSeq, msg) => Math.max(maxSeq, msg.seq),
          0,
        ) ??
        0;

      livePollInFlightRef.current = true;
      void api
        .fetchProjectLive(id, {
          sinceEventId,
          sinceBoardSeq: currentLatestBoardSeq > 0 ? currentLatestBoardSeq : undefined,
        })
        .then((delta: ProjectLiveDelta) => {
          if (selectedIdRef.current !== id) return;
          const latestDetail =
            detailRef.current && detailRef.current.project.id === id
              ? detailRef.current
              : null;

          const mergeLiveDelta = (prev: ProjectDetail): ProjectDetail => {
            const existingMsgs = prev.boardMessages ?? [];
            const incomingMsgs = delta.boardMessages ?? [];
            let mergedMsgs = existingMsgs;
            if (incomingMsgs.length > 0) {
              const bySeq = new Map<number, BoardMessage>();
              for (const m of existingMsgs) bySeq.set(m.seq, m);
              for (const m of incomingMsgs) bySeq.set(m.seq, m);
              mergedMsgs = Array.from(bySeq.values())
                .sort((a, b) => a.seq - b.seq)
                .slice(-300);
            }
            const nextLatestBoardSeq = Math.max(
              prev.latestBoardSeq ?? 0,
              delta.latestBoardSeq ?? 0,
              mergedMsgs.length > 0 ? mergedMsgs[mergedMsgs.length - 1].seq : 0,
            );
            const nextConnectedWatchers = Array.isArray(delta.connectedWatchers)
              ? delta.connectedWatchers
              : delta.watcherOnline
                ? (prev.connectedWatchers ?? [])
                : [];
            return {
              ...prev,
              connectedWatchers: nextConnectedWatchers,
              runs: Array.isArray(delta.runs) ? delta.runs : prev.runs,
              locks: Array.isArray(delta.locks) ? delta.locks : prev.locks,
              agents: Array.isArray(delta.agents) ? delta.agents : prev.agents,
              boardMessages: mergedMsgs,
              latestBoardSeq: nextLatestBoardSeq,
              ...(typeof delta.unreadChatCount === "number"
                ? { chatUnreadCount: delta.unreadChatCount }
                : {}),
            };
          };

          setDetail((prev) =>
            prev && prev.project.id === id ? mergeLiveDelta(prev) : prev,
          );
          updateCachedProjectDetail(detailCacheRef.current, id, mergeLiveDelta);

          const currentLatestChatAt = (latestDetail?.chatMessages ?? []).reduce(
            (maxAt, msg) =>
              msg.id.startsWith("opt_") ? maxAt : Math.max(maxAt, msg.createdAt),
            0,
          );
          if (
            typeof delta.latestChatAt === "number" &&
            delta.latestChatAt > currentLatestChatAt
          ) {
            const activeAgent = selectedChatAgentRef.current;
            void api
              .getChat(id, undefined, activeAgent)
              .then((chatState) => {
                if (
                  selectedIdRef.current !== id ||
                  selectedChatAgentRef.current !== activeAgent
                ) {
                  return;
                }
                const applyChat = (prev: ProjectDetail): ProjectDetail => ({
                  ...prev,
                  chatMessages: chatState.messages,
                  chatUnreadCount: chatState.unreadCount,
                  chatLastReadAt: chatState.lastReadAt,
                });
                setDetail((prev) =>
                  prev && prev.project.id === id ? applyChat(prev) : prev,
                );
                updateCachedProjectDetail(detailCacheRef.current, id, applyChat);
              })
              .catch(() => {});
          }

          const currentEventId = latestDetail?.events[0]?.id ?? null;
          const currentVersion = latestDetail?.versions[0]?.version ?? 0;
          const eventAdvanced = Boolean(
            delta.latestEventId && delta.latestEventId !== currentEventId,
          );
          const versionAdvanced =
            typeof delta.latestVersion === "number" &&
            delta.latestVersion > currentVersion;

          if (!latestDetail || eventAdvanced || versionAdvanced) {
            refreshActiveProject(id);
          }
        })
        .catch((err) => {
          if (err instanceof ApiError && err.status === 404) {
            liveEndpointUnsupportedRef.current = true;
            refreshActiveProject(id);
          }
          // ignore transient network errors
        })
        .finally(() => {
          livePollInFlightRef.current = false;
        });
    },
    [refreshActiveProject],
  );

  const handleControlAgent = useCallback(
    async (
      projectId: string,
      name: string,
      input: { action: "cancel" | "kill" | "switch_model"; model?: string },
    ) => {
      const res = await api.controlProjectAgent(projectId, name, input);
      if (res.agent) {
        const updatedAgent = res.agent;
        const applyAgent = (prev: ProjectDetail): ProjectDetail => {
          const existing = prev.agents ?? [];
          const hasExisting = existing.some(
            (a) => a.name === updatedAgent.name,
          );
          const nextAgents = hasExisting
            ? existing.map((a) =>
                a.name === updatedAgent.name ? updatedAgent : a,
              )
            : [...existing, updatedAgent];
          return { ...prev, agents: nextAgents };
        };
        setDetail((prev) =>
          prev && prev.project.id === projectId ? applyAgent(prev) : prev,
        );
        updateCachedProjectDetail(
          detailCacheRef.current,
          projectId,
          applyAgent,
        );
      }
      flash(
        input.action === "cancel"
          ? `Cancelled turn for ${name}`
          : input.action === "kill"
            ? `Sent kill signal to ${name}`
            : `Switching ${name} to ${input.model ?? "new model"}`,
      );
      pollProjectLive(projectId);
    },
    [flash, pollProjectLive],
  );

  const handlePostBoardMessage = useCallback(
    async (
      projectId: string,
      input: { text: string; channel?: string; issueNumber?: number },
    ) => {
      const res = await api.postProjectBoard(projectId, input);
      if (res.message) {
        const posted = res.message;
        const appendBoard = (prev: ProjectDetail): ProjectDetail => {
          const bySeq = new Map<number, BoardMessage>();
          for (const m of prev.boardMessages ?? []) bySeq.set(m.seq, m);
          bySeq.set(posted.seq, posted);
          const merged = Array.from(bySeq.values())
            .sort((a, b) => a.seq - b.seq)
            .slice(-300);
          return {
            ...prev,
            boardMessages: merged,
            latestBoardSeq: Math.max(prev.latestBoardSeq ?? 0, posted.seq),
          };
        };
        setDetail((prev) =>
          prev && prev.project.id === projectId ? appendBoard(prev) : prev,
        );
        updateCachedProjectDetail(
          detailCacheRef.current,
          projectId,
          appendBoard,
        );
      }
      pollProjectLive(projectId);
    },
    [pollProjectLive],
  );

  const loadSharedFiles = useCallback(async () => {
    setSharedFilesLoading(true);
    try {
      const res = await api.listSharedFiles();
      setSharedFiles(res.sharedFiles);
    } catch {
      // non-fatal
    } finally {
      setSharedFilesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authState !== "authed") return;
    let cancelled = false;
    setProjectsError(null);
    void loadSharedFiles();
    void loadProjects().catch((err) => {
      if (cancelled) return;
      const msg =
        err instanceof Error ? err.message : "Failed to load projects";
      setProjectsError(msg);
      setProjectsLoaded(true);
      flash(msg);
    });
    return () => {
      cancelled = true;
    };
  }, [authState, loadProjects, flash]);

  useEffect(() => {
    if (authState !== "authed" || !selectedId || isCrossProjectView) return;
    let cancelled = false;
    setDetailError(null);
    void loadDetail(selectedId, true).catch((err) => {
      if (cancelled) return;
      const msg =
        err instanceof Error ? err.message : "Failed to load project";
      setDetailError(msg);
      flash(msg);
    });
    return () => {
      cancelled = true;
    };
  }, [authState, selectedId, isCrossProjectView, loadDetail, flash]);

  useEffect(() => {
    if (authState !== "authed" || !isCrossProjectView) return;
    void loadUnifiedFeed(unifiedFeedLimitRef.current, {
      showSpinner: !unifiedFeedLoadedRef.current,
    });
  }, [authState, isCrossProjectView, loadUnifiedFeed]);

  const [clockNow, setClockNow] = useState(Date.now);
  const [seenLogEventIdByProject, setSeenLogEventIdByProject] = useState<
    Record<string, string>
  >({});

  useEffect(() => {
    const t = setInterval(() => setClockNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);

  const hasConnectedWatcher =
    detail?.project.status === "active" &&
    (detail.connectedWatchers?.length ?? 0) > 0;
  const hasRunningAgents = hasLiveAgentActivity(
    detail?.runs ?? [],
    detail?.locks ?? [],
    hasConnectedWatcher,
    clockNow,
    detail?.agents ?? [],
  );

  const latestDetailEventId = detail?.events[0]?.id ?? null;
  const detailProjectId = detail?.project.id ?? null;
  useEffect(() => {
    if (!detailProjectId || !latestDetailEventId) return;
    setSeenLogEventIdByProject((prev) => {
      const existing = prev[detailProjectId];
      if (!existing || activeTab === "events") {
        if (existing === latestDetailEventId) return prev;
        return { ...prev, [detailProjectId]: latestDetailEventId };
      }
      return prev;
    });
  }, [detailProjectId, latestDetailEventId, activeTab]);

  const isWaitingForWatcher = Boolean(
    selectedId &&
      !isCrossProjectView &&
      reconnectingWatcherProjectId === selectedId &&
      detail?.project.id === selectedId &&
      detail.project.status === "active" &&
      (detail.connectedWatchers?.length ?? 0) === 0,
  );

  useEffect(() => {
    if (!reconnectingWatcherProjectId) return;
    if (
      detail?.project.id === reconnectingWatcherProjectId &&
      ((detail.connectedWatchers?.length ?? 0) > 0 ||
        detail.project.status !== "active")
    ) {
      if (reconnectingWatcherTimerRef.current != null) {
        window.clearTimeout(reconnectingWatcherTimerRef.current);
        reconnectingWatcherTimerRef.current = null;
      }
      setReconnectingWatcherProjectId(null);
    }
  }, [reconnectingWatcherProjectId, detail]);

  useEffect(() => {
    return () => {
      if (reconnectingWatcherTimerRef.current != null) {
        window.clearTimeout(reconnectingWatcherTimerRef.current);
        reconnectingWatcherTimerRef.current = null;
      }
    };
  }, []);

  const upcomingWakeups = useMemo(
    () =>
      detail
        ? collectUpcomingWakeups(
            detail.issues,
            detail.scheduledWakeups ?? [],
            clockNow,
          )
        : [],
    [detail, clockNow],
  );

  const mergedAssignedIssues = useMemo(() => {
    const currentDetail =
      !isCrossProjectView &&
      detail &&
      selectedId &&
      detail.project.id === selectedId
        ? detail
        : null;
    return mergeAssignedIssues(assignedIssues, currentDetail, userEmail);
  }, [assignedIssues, detail, selectedId, userEmail, isCrossProjectView]);

  const nextAssignedIssue = useMemo(() => {
    const currentDetail =
      !isCrossProjectView &&
      detail &&
      selectedId &&
      detail.project.id === selectedId
        ? detail
        : null;
    return pickNextAssignedIssue({
      assignedIssues: mergedAssignedIssues,
      projects,
      currentProjectId: isCrossProjectView
        ? null
        : (currentDetail?.project.id ?? selectedId),
      currentIssueNumber:
        !isCrossProjectView && activeTab === "issues"
          ? selectedIssueNumber
          : null,
    });
  }, [
    mergedAssignedIssues,
    detail,
    selectedId,
    projects,
    activeTab,
    selectedIssueNumber,
    isCrossProjectView,
  ]);

  // Refresh cross-project assigned issues whenever Ctrl+K opens so the count is fresh
  useEffect(() => {
    if (authState !== "authed" || !showCommandPalette) return;
    void loadProjects().catch(() => {});
  }, [authState, showCommandPalette, loadProjects]);

  const openBillingModal = useCallback((reason?: string | null) => {
    setBillingModalReason(reason ?? null);
    setShowBillingModal(true);
  }, []);

  const closeBillingModal = useCallback(() => {
    setShowBillingModal(false);
    setBillingModalReason(null);
  }, []);

  const loadBillingStatus = useCallback(async (): Promise<BillingStatus | null> => {
    setBillingLoading(true);
    try {
      const res = await api.getBillingStatus();
      setBillingStatus(res);
      return res;
    } catch {
      // keep existing state on transient error
      return null;
    } finally {
      setBillingLoading(false);
    }
  }, []);

  useEffect(() => {
    if (authState !== "authed") {
      setBillingStatus(null);
      return;
    }
    let cancelBillingPoll: (() => void) | null = null;
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      const billingParam = params.get("billing");
      const oauthConnected = params.get("oauth_connected");
      const oauthError = params.get("oauth_error");
      let dirty = false;
      if (billingParam === "success" || billingParam === "cancelled") {
        params.delete("billing");
        dirty = true;
        if (billingParam === "success") {
          pendingBillingSuccessRef.current = true;
        }
      }
      if (oauthConnected) {
        params.delete("oauth_connected");
        dirty = true;
        flash(`Connected ${oauthConnected} via OAuth`);
      } else if (oauthError) {
        params.delete("oauth_error");
        dirty = true;
        flash(oauthError);
      }
      if (dirty) {
        const qs = params.toString();
        window.history.replaceState(
          null,
          "",
          `${window.location.pathname}${qs ? `?${qs}` : ""}${window.location.hash}`,
        );
      }
    }
    if (pendingBillingSuccessRef.current) {
      cancelBillingPoll = startBillingActivationPoll({
        fetchBilling: loadBillingStatus,
        onPending: () => flash("Payment received — activating Pro..."),
        onActivated: () => {
          pendingBillingSuccessRef.current = false;
          flash("Pro plan active");
        },
        onExhausted: () => {
          pendingBillingSuccessRef.current = false;
        },
      });
    } else {
      void loadBillingStatus();
    }
    return () => {
      cancelBillingPoll?.();
    };
  }, [authState, loadBillingStatus, flash]);

  const prevHasRunningAgentsRef = useRef(false);

  useEffect(() => {
    if (authState === "authed" && (showBillingModal || showMobileMenu)) {
      void loadBillingStatus();
    }
  }, [authState, showBillingModal, showMobileMenu, loadBillingStatus]);

  useEffect(() => {
    if (showCollaboratorsModal) trackEvent("connect_modal_opened");
  }, [showCollaboratorsModal]);

  useEffect(() => {
    if (showBillingModal) trackEvent("billing_modal_opened");
  }, [showBillingModal]);

  useEffect(() => {
    const wasRunning = prevHasRunningAgentsRef.current;
    prevHasRunningAgentsRef.current = hasRunningAgents;
    if (authState === "authed" && wasRunning && !hasRunningAgents) {
      void loadBillingStatus();
    }
  }, [authState, hasRunningAgents, loadBillingStatus]);

  useEffect(() => {
    if (authState !== "authed") return;
    const timer = setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void loadBillingStatus();
    }, 60_000);
    return () => clearInterval(timer);
  }, [authState, loadBillingStatus]);

  // Background-prefetch the project holding the next assigned issue so Ctrl+K jump is instant
  useEffect(() => {
    if (
      authState !== "authed" ||
      !nextAssignedIssue ||
      (!isCrossProjectView && nextAssignedIssue.projectId === selectedId)
    ) {
      return;
    }
    prefetchProjectDetail(
      nextAssignedIssue.projectId,
      nextAssignedIssue.number,
      showCommandPalette ? 5_000 : DEFAULT_PREFETCH_TTL_MS,
    );
  }, [
    authState,
    nextAssignedIssue?.projectId,
    nextAssignedIssue?.number,
    selectedId,
    isCrossProjectView,
    showCommandPalette,
    prefetchProjectDetail,
  ]);

  // Poll every 2s while Claire is running, 4s when idle (or on /highlights / /issues), and refresh immediately on tab focus/visibility
  useEffect(() => {
    if (authState !== "authed") return;
    if (isCrossProjectView) {
      const refreshCrossProject = () => {
        if (refreshInFlightRef.current) return;
        refreshInFlightRef.current = true;
        void Promise.all([
          loadProjects(),
          loadUnifiedFeed(unifiedFeedLimitRef.current),
        ])
          .catch(() => {
            // ignore transient background poll errors
          })
          .finally(() => {
            refreshInFlightRef.current = false;
          });
      };
      const timer = setInterval(
        () => {
          if (document.visibilityState === "hidden") return;
          refreshCrossProject();
        },
        crossProjectLiveActivity.length > 0 ? 2500 : 4000,
      );
      const onVisibilityOrFocus = () => {
        if (document.visibilityState === "visible") {
          refreshCrossProject();
        }
      };
      window.addEventListener("focus", onVisibilityOrFocus);
      window.addEventListener("online", onVisibilityOrFocus);
      document.addEventListener("visibilitychange", onVisibilityOrFocus);
      return () => {
        clearInterval(timer);
        window.removeEventListener("focus", onVisibilityOrFocus);
        window.removeEventListener("online", onVisibilityOrFocus);
        document.removeEventListener("visibilitychange", onVisibilityOrFocus);
      };
    }

    if (!selectedId) return;
    const intervalMs = isWaitingForWatcher ? 1000 : 2000;
    const timer = setInterval(() => {
      if (document.visibilityState === "hidden") return;
      pollProjectLive(selectedId);
    }, intervalMs);

    const onVisibilityOrFocus = () => {
      if (document.visibilityState === "visible") {
        refreshActiveProject(selectedId);
      }
    };
    window.addEventListener("focus", onVisibilityOrFocus);
    window.addEventListener("online", onVisibilityOrFocus);
    document.addEventListener("visibilitychange", onVisibilityOrFocus);

    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", onVisibilityOrFocus);
      window.removeEventListener("online", onVisibilityOrFocus);
      document.removeEventListener("visibilitychange", onVisibilityOrFocus);
    };
  }, [
    authState,
    selectedId,
    isCrossProjectView,
    hasRunningAgents,
    isWaitingForWatcher,
    pollProjectLive,
    refreshActiveProject,
    loadProjects,
    loadUnifiedFeed,
    crossProjectLiveActivity.length > 0,
  ]);

  // Register PWA service worker and capture install prompt if available
  useEffect(() => {
    void registerServiceWorker();
    const onBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onAppInstalled = () => {
      setInstallPrompt(null);
    };
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    window.addEventListener("appinstalled", onAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
      window.removeEventListener("appinstalled", onAppInstalled);
    };
  }, []);

  // Sync push subscription state & refresh immediately when a background push arrives
  useEffect(() => {
    if (authState !== "authed") return;
    let cancelled = false;
    void syncExistingPushSubscription().then((state) => {
      if (!cancelled) setPushState(state);
    });
    if (!("serviceWorker" in navigator)) {
      return () => {
        cancelled = true;
      };
    }
    const onSwMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string } | null;
      if (data?.type === "declare:push") {
        if (isCrossProjectViewRef.current) {
          void loadProjects().catch(() => {});
          void loadUnifiedFeed(unifiedFeedLimitRef.current);
        } else if (selectedIdRef.current) {
          refreshActiveProject(selectedIdRef.current);
        }
      }
    };
    navigator.serviceWorker.addEventListener("message", onSwMessage);
    return () => {
      cancelled = true;
      navigator.serviceWorker.removeEventListener("message", onSwMessage);
    };
  }, [authState, refreshActiveProject, loadProjects, loadUnifiedFeed]);

  const unreadOpenIssuesCount =
    detail?.issues.filter((i) => i.status === "open" && i.isUnread).length ?? 0;

  const totalUnreadAssignedCount = useMemo(
    () => mergedAssignedIssues.filter((i) => i.isUnread).length,
    [mergedAssignedIssues],
  );

  // Keep PWA app icon badge, tab favicon notification dot, and tab title in sync across all projects
  useEffect(() => {
    const unreadCount = authState === "authed" ? totalUnreadAssignedCount : 0;
    void syncAppBadge(unreadCount);
    syncFaviconDot(unreadCount > 0);

    if (typeof document === "undefined") return;
    if (publicMovieToken) return;
    if (isBlog) {
      const post = findBlogPostBySlug(blogSlug);
      document.title = post ? `${post.title} — declare` : "Blog — declare";
      return;
    }
    if (isHowItWorks) {
      document.title = "How it works — declare";
      return;
    }
    if (authState !== "authed" || isLandingPage) {
      document.title = "declare — Stop managing agent chat threads";
      return;
    }
    if (isCrossProjectView) {
      const baseTitle =
        crossProjectTab === "highlights"
          ? "Highlights — declare"
          : crossProjectTab === "projects"
            ? "Projects — declare"
            : crossProjectTab === "shared"
              ? "Shared files — declare"
              : "Assigned to you — declare";
      document.title =
        unreadCount > 0 ? `(${unreadCount}) ${baseTitle}` : baseTitle;
      return;
    }
    if (!detail?.project) {
      document.title = unreadCount > 0 ? `(${unreadCount}) declare` : "declare";
      return;
    }
    const baseTitle = `${detail.project.name} — declare`;
    document.title =
      unreadCount > 0 ? `(${unreadCount}) ${baseTitle}` : baseTitle;
  }, [
    authState,
    publicMovieToken,
    isBlog,
    blogSlug,
    isHowItWorks,
    isLandingPage,
    isCrossProjectView,
    crossProjectTab,
    detail?.project?.name,
    totalUnreadAssignedCount,
  ]);

  const handleMarkIssueRead = useCallback(
    (issueId: string) => {
      const projectId = detail?.project?.id;
      if (!projectId) return;
      const now = Date.now();
      let didMark = false;
      const markReadInDetail = (prev: ProjectDetail): ProjectDetail => {
        const target = prev.issues.find((i) => i.id === issueId);
        if (!target || !target.isUnread) return prev;
        didMark = true;
        return {
          ...prev,
          issues: prev.issues.map((i) =>
            i.id === issueId
              ? { ...i, isUnread: false, lastReadAt: Math.max(now, i.updatedAt) }
              : i,
          ),
        };
      };
      setDetail((prev) =>
        prev && prev.project.id === projectId ? markReadInDetail(prev) : prev,
      );
      updateCachedProjectDetail(detailCacheRef.current, projectId, (cached) => {
        const target = cached.issues.find((i) => i.id === issueId);
        if (!target || !target.isUnread) return cached;
        return {
          ...cached,
          issues: cached.issues.map((i) =>
            i.id === issueId
              ? { ...i, isUnread: false, lastReadAt: Math.max(now, i.updatedAt) }
              : i,
          ),
        };
      });
      if (didMark) {
        setProjects((prev) =>
          prev.map((p) =>
            p.id === projectId
              ? { ...p, unreadIssuesCount: Math.max(0, p.unreadIssuesCount - 1) }
              : p,
          ),
        );
        setAssignedIssues((prev) =>
          prev.map((item) =>
            item.id === issueId ? { ...item, isUnread: false } : item,
          ),
        );
      }
      void api.markIssueRead(projectId, issueId).catch(() => {
        // ignore transient network failure; next poll reconciles
      });
    },
    [detail?.project?.id],
  );

  const handleMarkIssueUnread = useCallback(
    (issueId: string) => {
      const projectId = detail?.project?.id;
      if (!projectId) return;
      let didFlip = false;
      setDetail((prev) => {
        if (!prev || prev.project.id !== projectId) return prev;
        const target = prev.issues.find((i) => i.id === issueId);
        if (!target || target.isUnread || !isInUserQueue(target, userEmail)) {
          return prev;
        }
        didFlip = true;
        return {
          ...prev,
          issues: prev.issues.map((i) =>
            i.id === issueId ? { ...i, isUnread: true, lastReadAt: 0 } : i,
          ),
        };
      });
      updateCachedProjectDetail(detailCacheRef.current, projectId, (cached) => {
        const target = cached.issues.find((i) => i.id === issueId);
        if (!target || target.isUnread || !isInUserQueue(target, userEmail)) {
          return cached;
        }
        return {
          ...cached,
          issues: cached.issues.map((i) =>
            i.id === issueId ? { ...i, isUnread: true, lastReadAt: 0 } : i,
          ),
        };
      });
      if (didFlip) {
        setProjects((prev) =>
          prev.map((p) =>
            p.id === projectId
              ? { ...p, unreadIssuesCount: p.unreadIssuesCount + 1 }
              : p,
          ),
        );
        setAssignedIssues((prev) =>
          prev.map((item) =>
            item.id === issueId ? { ...item, isUnread: true } : item,
          ),
        );
      }
      flash("Marked unread");
      void api.markIssueUnread(projectId, issueId).catch(() => {
        // ignore transient network failure; next poll reconciles
      });
    },
    [detail?.project?.id, userEmail, flash],
  );

  const handleAcknowledgeIssue = useCallback(
    (projectId: string, issueId: string) => {
      const now = Date.now();
      const pendingEntry: PendingIssueAcknowledge = {
        projectId,
        issueId,
        acknowledgedAt: now,
      };
      pendingAcknowledgesRef.current.set(issueId, pendingEntry);
      projectMutationVersionRef.current.set(
        projectId,
        (projectMutationVersionRef.current.get(projectId) ?? 0) + 1,
      );
      projectsMutationVersionRef.current += 1;

      const currentAssigned = assignedIssuesRef.current.find(
        (item) => item.id === issueId,
      );
      const currentDetailIssue =
        detailRef.current?.project.id === projectId
          ? detailRef.current.issues.find((i) => i.id === issueId)
          : detailCacheRef.current
              .get(projectId)
              ?.detail.issues.find((i) => i.id === issueId);
      const stillAssigned = currentDetailIssue
        ? isAssignedToOwner(currentDetailIssue, userEmail)
        : false;
      const wasUnread = Boolean(
        !stillAssigned &&
          (currentAssigned?.isUnread || currentDetailIssue?.isUnread),
      );

      setAssignedIssues((prev) => prev.filter((item) => item.id !== issueId));

      const clearInDetail = (prev: ProjectDetail): ProjectDetail => {
        const target = prev.issues.find((i) => i.id === issueId);
        if (!target) return prev;
        const targetStillAssigned = isAssignedToOwner(target, userEmail);
        return {
          ...prev,
          issues: prev.issues.map((i) =>
            i.id === issueId
              ? {
                  ...i,
                  isNotified: false,
                  notifiedAt: null,
                  notifiedCommentId: null,
                  isUnread: targetStillAssigned ? i.isUnread : false,
                  lastReadAt: Math.max(i.lastReadAt ?? 0, now, i.updatedAt),
                }
              : i,
          ),
        };
      };

      setDetail((prev) =>
        prev && prev.project.id === projectId ? clearInDetail(prev) : prev,
      );
      updateCachedProjectDetail(
        detailCacheRef.current,
        projectId,
        clearInDetail,
      );

      if (wasUnread) {
        setProjects((prev) =>
          prev.map((p) =>
            p.id === projectId
              ? { ...p, unreadIssuesCount: Math.max(0, p.unreadIssuesCount - 1) }
              : p,
          ),
        );
      }

      flash("Acknowledged");
      void api
        .acknowledgeIssue(projectId, issueId)
        .then(() => {
          projectMutationVersionRef.current.set(
            projectId,
            (projectMutationVersionRef.current.get(projectId) ?? 0) + 1,
          );
          projectsMutationVersionRef.current += 1;
          if (pendingAcknowledgesRef.current.get(issueId) === pendingEntry) {
            pendingAcknowledgesRef.current.delete(issueId);
          }
        })
        .catch((err) => {
          projectMutationVersionRef.current.set(
            projectId,
            (projectMutationVersionRef.current.get(projectId) ?? 0) + 1,
          );
          projectsMutationVersionRef.current += 1;
          if (pendingAcknowledgesRef.current.get(issueId) === pendingEntry) {
            pendingAcknowledgesRef.current.delete(issueId);
          }
          flash(
            err instanceof Error ? err.message : "Failed to acknowledge issue",
          );
          void loadProjects().catch(() => {});
          if (
            selectedIdRef.current === projectId &&
            !isCrossProjectViewRef.current
          ) {
            void loadDetail(projectId, false).catch(() => {});
          }
        });
    },
    [userEmail, flash, loadProjects, loadDetail],
  );

  const handleSnoozeIssue = useCallback(
    (projectId: string, issueId: string, snoozedUntil: number) => {
      const now = Date.now();
      const pendingEntry: PendingIssueSnooze = {
        projectId,
        issueId,
        snoozedUntil,
        updatedAt: now,
      };
      pendingSnoozesRef.current.set(issueId, pendingEntry);
      projectMutationVersionRef.current.set(
        projectId,
        (projectMutationVersionRef.current.get(projectId) ?? 0) + 1,
      );
      projectsMutationVersionRef.current += 1;

      const currentAssigned = assignedIssuesRef.current.find(
        (item) => item.id === issueId,
      );
      const currentDetailIssue =
        detailRef.current?.project.id === projectId
          ? detailRef.current.issues.find((i) => i.id === issueId)
          : detailCacheRef.current
              .get(projectId)
              ?.detail.issues.find((i) => i.id === issueId);
      const wasUnread = Boolean(
        currentAssigned?.isUnread || currentDetailIssue?.isUnread,
      );

      setAssignedIssues((prev) => prev.filter((item) => item.id !== issueId));

      const applySnooze = (prev: ProjectDetail): ProjectDetail => ({
        ...prev,
        issues: prev.issues.map((i) =>
          i.id === issueId
            ? {
                ...i,
                snoozedUntil,
                isUnread: false,
                lastReadAt: Math.max(i.lastReadAt ?? 0, now, i.updatedAt),
              }
            : i,
        ),
      });

      setDetail((prev) =>
        prev && prev.project.id === projectId ? applySnooze(prev) : prev,
      );
      updateCachedProjectDetail(
        detailCacheRef.current,
        projectId,
        applySnooze,
      );

      if (wasUnread) {
        setProjects((prev) =>
          prev.map((p) =>
            p.id === projectId
              ? { ...p, unreadIssuesCount: Math.max(0, p.unreadIssuesCount - 1) }
              : p,
          ),
        );
      }

      flash(`Snoozed until ${formatSnoozeUntil(snoozedUntil, now)}`);
      void api
        .snoozeIssue(projectId, issueId, snoozedUntil)
        .then(() => {
          projectMutationVersionRef.current.set(
            projectId,
            (projectMutationVersionRef.current.get(projectId) ?? 0) + 1,
          );
          projectsMutationVersionRef.current += 1;
          if (pendingSnoozesRef.current.get(issueId) === pendingEntry) {
            pendingSnoozesRef.current.delete(issueId);
          }
        })
        .catch((err) => {
          projectMutationVersionRef.current.set(
            projectId,
            (projectMutationVersionRef.current.get(projectId) ?? 0) + 1,
          );
          projectsMutationVersionRef.current += 1;
          if (pendingSnoozesRef.current.get(issueId) === pendingEntry) {
            pendingSnoozesRef.current.delete(issueId);
          }
          flash(
            err instanceof Error ? err.message : "Failed to snooze issue",
          );
          void loadProjects().catch(() => {});
          if (
            selectedIdRef.current === projectId &&
            !isCrossProjectViewRef.current
          ) {
            void loadDetail(projectId, false).catch(() => {});
          }
        });
    },
    [flash, loadProjects, loadDetail],
  );

  const handleUnsnoozeIssue = useCallback(
    (projectId: string, issueId: string) => {
      const now = Date.now();
      const pendingEntry: PendingIssueSnooze = {
        projectId,
        issueId,
        snoozedUntil: null,
        updatedAt: now,
      };
      pendingSnoozesRef.current.set(issueId, pendingEntry);
      projectMutationVersionRef.current.set(
        projectId,
        (projectMutationVersionRef.current.get(projectId) ?? 0) + 1,
      );
      projectsMutationVersionRef.current += 1;

      const clearSnooze = (prev: ProjectDetail): ProjectDetail => ({
        ...prev,
        issues: prev.issues.map((i) =>
          i.id === issueId ? { ...i, snoozedUntil: null } : i,
        ),
      });

      setDetail((prev) =>
        prev && prev.project.id === projectId ? clearSnooze(prev) : prev,
      );
      updateCachedProjectDetail(
        detailCacheRef.current,
        projectId,
        clearSnooze,
      );

      flash("Unsnoozed");
      void api
        .unsnoozeIssue(projectId, issueId)
        .then(() => {
          projectMutationVersionRef.current.set(
            projectId,
            (projectMutationVersionRef.current.get(projectId) ?? 0) + 1,
          );
          projectsMutationVersionRef.current += 1;
          if (pendingSnoozesRef.current.get(issueId) === pendingEntry) {
            pendingSnoozesRef.current.delete(issueId);
          }
          void loadProjects().catch(() => {});
          if (
            selectedIdRef.current === projectId &&
            !isCrossProjectViewRef.current
          ) {
            void loadDetail(projectId, false).catch(() => {});
          }
        })
        .catch((err) => {
          projectMutationVersionRef.current.set(
            projectId,
            (projectMutationVersionRef.current.get(projectId) ?? 0) + 1,
          );
          projectsMutationVersionRef.current += 1;
          if (pendingSnoozesRef.current.get(issueId) === pendingEntry) {
            pendingSnoozesRef.current.delete(issueId);
          }
          flash(
            err instanceof Error ? err.message : "Failed to unsnooze issue",
          );
          void loadProjects().catch(() => {});
          if (
            selectedIdRef.current === projectId &&
            !isCrossProjectViewRef.current
          ) {
            void loadDetail(projectId, false).catch(() => {});
          }
        });
    },
    [flash, loadProjects, loadDetail],
  );

  const handleMarkAllIssuesRead = useCallback(
    (issueIds: string[]) => {
      const projectId = detail?.project?.id;
      if (!projectId || issueIds.length === 0) return;
      const idSet = new Set(issueIds);
      const now = Date.now();
      let markedCount = 0;
      setDetail((prev) => {
        if (!prev || prev.project.id !== projectId) return prev;
        const nextIssues = prev.issues.map((i) => {
          if (idSet.has(i.id) && i.isUnread) {
            markedCount += 1;
            return { ...i, isUnread: false, lastReadAt: Math.max(now, i.updatedAt) };
          }
          return i;
        });
        return markedCount > 0 ? { ...prev, issues: nextIssues } : prev;
      });
      updateCachedProjectDetail(detailCacheRef.current, projectId, (cached) => {
        let changed = false;
        const nextIssues = cached.issues.map((i) => {
          if (idSet.has(i.id) && i.isUnread) {
            changed = true;
            return { ...i, isUnread: false, lastReadAt: Math.max(now, i.updatedAt) };
          }
          return i;
        });
        return changed ? { ...cached, issues: nextIssues } : cached;
      });
      if (markedCount > 0) {
        setProjects((prev) =>
          prev.map((p) =>
            p.id === projectId
              ? {
                  ...p,
                  unreadIssuesCount: Math.max(0, p.unreadIssuesCount - markedCount),
                }
              : p,
          ),
        );
        setAssignedIssues((prev) =>
          prev.map((item) =>
            idSet.has(item.id) ? { ...item, isUnread: false } : item,
          ),
        );
        flash("Marked all read");
      }
      void api.markAllIssuesRead(projectId, issueIds).catch(() => {
        // ignore transient network failure; next poll reconciles
      });
    },
    [detail?.project?.id, flash],
  );

  const handleMarkChatRead = useCallback(() => {
    const current = detailRef.current;
    if (!current || (current.chatUnreadCount ?? 0) <= 0) return;
    const projectId = current.project.id;
    const agentHandle = selectedChatAgentRef.current;
    const now = Date.now();
    const clearUnread = (prev: ProjectDetail): ProjectDetail => ({
      ...prev,
      chatUnreadCount: 0,
      chatLastReadAt: Math.max(prev.chatLastReadAt ?? 0, now),
    });
    setDetail((prev) =>
      prev && prev.project.id === projectId ? clearUnread(prev) : prev,
    );
    updateCachedProjectDetail(detailCacheRef.current, projectId, clearUnread);
    void api.markChatRead(projectId, agentHandle).catch(() => {});
  }, []);

  const handleSelectChatAgent = useCallback((rawHandle: string) => {
    const handle = rawHandle.trim().toLowerCase().replace(/^@+/, "") || "claire";
    setSelectedChatAgent(handle);
    selectedChatAgentRef.current = handle;
    const projectId = selectedIdRef.current;
    if (!projectId) return;
    void api
      .getChat(projectId, 80, handle)
      .then((chatState) => {
        if (
          selectedIdRef.current !== projectId ||
          selectedChatAgentRef.current !== handle
        ) {
          return;
        }
        const applyChat = (prev: ProjectDetail): ProjectDetail => ({
          ...prev,
          chatMessages: chatState.messages,
          chatUnreadCount: chatState.unreadCount,
          chatLastReadAt: chatState.lastReadAt,
        });
        setDetail((prev) =>
          prev && prev.project.id === projectId ? applyChat(prev) : prev,
        );
        updateCachedProjectDetail(detailCacheRef.current, projectId, applyChat);
      })
      .catch(() => {});
  }, []);

  const handleMarkAllAssignedIssuesRead = useCallback(
    (issuesToMark: AssignedIssueSummary[]) => {
      const byProject = groupUnreadIdsByProject(issuesToMark);
      if (byProject.size === 0) return;
      const allIdSet = new Set<string>();
      for (const ids of byProject.values()) {
        for (const id of ids) allIdSet.add(id);
      }
      const now = Date.now();

      setAssignedIssues((prev) =>
        prev.map((item) =>
          allIdSet.has(item.id) ? { ...item, isUnread: false } : item,
        ),
      );
      setProjects((prev) =>
        prev.map((p) => {
          const count = byProject.get(p.id)?.length ?? 0;
          if (count === 0) return p;
          return {
            ...p,
            unreadIssuesCount: Math.max(0, p.unreadIssuesCount - count),
          };
        }),
      );
      setDetail((prev) => {
        if (!prev) return prev;
        const projIds = byProject.get(prev.project.id);
        if (!projIds || projIds.length === 0) return prev;
        const projIdSet = new Set(projIds);
        let changed = false;
        const nextIssues = prev.issues.map((i) => {
          if (projIdSet.has(i.id) && i.isUnread) {
            changed = true;
            return { ...i, isUnread: false, lastReadAt: Math.max(now, i.updatedAt) };
          }
          return i;
        });
        return changed ? { ...prev, issues: nextIssues } : prev;
      });
      for (const [projectId, ids] of byProject.entries()) {
        const projIdSet = new Set(ids);
        updateCachedProjectDetail(detailCacheRef.current, projectId, (cached) => {
          let changed = false;
          const nextIssues = cached.issues.map((i) => {
            if (projIdSet.has(i.id) && i.isUnread) {
              changed = true;
              return { ...i, isUnread: false, lastReadAt: Math.max(now, i.updatedAt) };
            }
            return i;
          });
          return changed ? { ...cached, issues: nextIssues } : cached;
        });
      }
      flash("Marked all read");
      void Promise.all(
        [...byProject.entries()].map(([projectId, ids]) =>
          api.markAllIssuesRead(projectId, ids),
        ),
      ).catch(() => {
        // ignore transient network failure; next poll reconciles
      });
    },
    [flash],
  );

  const resolveWorkspacePath = (): string => {
    if (authState === "authed" && isCrossProjectView) {
      return crossProjectTab === "issues"
        ? ASSIGNED_ISSUES_PATH
        : crossProjectTab === "shared"
          ? SHARED_FILES_PATH
          : HIGHLIGHTS_FEED_PATH;
    }
    if (authState === "authed" && detail?.project) {
      return activeTab === "issues" && selectedIssueNumber != null
        ? buildIssuePath(detail.project.slug, selectedIssueNumber)
        : buildProjectPath(detail.project.slug, activeTab, {
            docPage: activeTab === "knowledge" ? selectedDocPage : null,
            eventId: activeTab === "events" ? selectedEventId : null,
          });
    }
    return "/";
  };

  const openLandingPage = () => {
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", LANDING_PAGE_PATH);
      trackPageview(LANDING_PAGE_PATH);
      window.scrollTo(0, 0);
    }
    setIsHowItWorks(false);
    setIsBlog(false);
    setIsLandingPage(true);
  };

  const closeLandingPage = () => {
    setIsLandingPage(false);
    if (typeof window !== "undefined") {
      const target = resolveWorkspacePath();
      window.history.pushState(null, "", target);
      trackPageview(target);
      window.scrollTo(0, 0);
    }
  };

  const openHowItWorks = () => {
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", HOW_IT_WORKS_PATH);
      trackPageview(HOW_IT_WORKS_PATH);
      window.scrollTo(0, 0);
    }
    setIsBlog(false);
    setIsHowItWorks(true);
  };

  const closeHowItWorks = () => {
    setIsHowItWorks(false);
    if (typeof window !== "undefined") {
      const target = isLandingPage ? LANDING_PAGE_PATH : resolveWorkspacePath();
      window.history.pushState(null, "", target);
      trackPageview(target);
      window.scrollTo(0, 0);
    }
  };

  const openSignInFromPublicView = (plan?: SignInPlanIntent) => {
    if (authState === "authed") {
      if (isBlog) {
        closeBlog();
      } else {
        closeHowItWorks();
      }
      return;
    }
    setIsHowItWorks(false);
    setIsBlog(false);
    setBlogSlug(null);
    if (typeof window !== "undefined") {
      const basePath = isLandingPage ? LANDING_PAGE_PATH : "/";
      const target = buildSignInPath({ basePath, plan });
      window.history.pushState(null, "", target);
      trackPageview(basePath);
    }
  };

  const openBlog = (slug?: string | null) => {
    const nextSlug = slug ?? null;
    const target = nextSlug ? buildBlogPostPath(nextSlug) : BLOG_PATH;
    if (typeof window !== "undefined") {
      window.history.pushState(null, "", target);
      trackPageview(target);
      window.scrollTo(0, 0);
    }
    setIsHowItWorks(false);
    setBlogSlug(nextSlug);
    setIsBlog(true);
  };

  const closeBlog = () => {
    setIsBlog(false);
    setBlogSlug(null);
    if (typeof window !== "undefined") {
      const target = isLandingPage ? LANDING_PAGE_PATH : resolveWorkspacePath();
      window.history.pushState(null, "", target);
      trackPageview(target);
      window.scrollTo(0, 0);
    }
  };

  // Auto-start the quick UI tour once for new users landing on their first starter project
  useEffect(() => {
    if (
      tourAutoStartedRef.current ||
      showTour ||
      showNewModal ||
      authState !== "authed" ||
      publicMovieToken ||
      isHowItWorks ||
      isBlog ||
      isLandingPage ||
      isCrossProjectView ||
      !detail ||
      !selectedId ||
      detail.project.id !== selectedId
    ) {
      return;
    }
    const isStarterProject =
      detail.versions.length <= 1 &&
      isStarterDocContent(detail.versions[0]?.content ?? "");
    if (
      !shouldAutoStartOnboardingTour({
        completed: hasCompletedOnboardingTour(),
        isStarterProject,
        projectsCount: projects.length,
        isKilled: detail.project.status === "killed",
      })
    ) {
      return;
    }
    const timer = window.setTimeout(() => {
      tourAutoStartedRef.current = true;
      setActiveTab("doc");
      setShowTour(true);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [
    authState,
    publicMovieToken,
    isHowItWorks,
    isBlog,
    isLandingPage,
    isCrossProjectView,
    detail,
    selectedId,
    projects.length,
    showTour,
    showNewModal,
  ]);

  const activeDetail =
    !isCrossProjectView && detail && selectedId && detail.project.id === selectedId
      ? detail
      : null;
  const hasActiveConnectedWatcher =
    activeDetail?.project.status === "active" &&
    (activeDetail.connectedWatchers?.length ?? 0) > 0;
  const liveActiveRuns = hasActiveConnectedWatcher ? activeDetail.runs : [];
  const liveActiveLocks = hasActiveConnectedWatcher
    ? (activeDetail.locks ?? [])
    : [];
  const liveActiveAgents = hasActiveConnectedWatcher
    ? (activeDetail.agents ?? [])
    : [];
  const isProjectAdmin = activeDetail?.viewerRole === "admin";
  const mergedUnifiedFeedItems = useMemo(() => {
    const keys = Object.keys(seenHighlightMap);
    if (keys.length === 0) return unifiedFeedItems;
    return unifiedFeedItems.map((item) => {
      const seenAt = seenHighlightMap[item.id];
      if (seenAt == null) return item;
      if (item.isSeen && (item.seenAt ?? 0) >= seenAt) return item;
      return {
        ...item,
        isSeen: true,
        seenAt: Math.max(item.seenAt ?? 0, seenAt),
      };
    });
  }, [unifiedFeedItems, seenHighlightMap]);

  const projectFeedItems = useMemo(() => {
    if (!activeDetail) return [];
    const mergedReads: Record<string, number> = {
      ...(activeDetail.highlightReads ?? {}),
      ...seenHighlightMap,
    };
    return buildProjectHighlightsFeed({
      project: activeDetail.project,
      highlights: activeDetail.highlights,
      movieHighlights: activeDetail.movieHighlights,
      highlightReads: mergedReads,
      viewerEmail: userEmail,
      isProjectAdmin,
    });
  }, [activeDetail, seenHighlightMap, userEmail, isProjectAdmin]);

  const unseenProjectFeedCount = useMemo(
    () => projectFeedItems.filter((item) => !item.isSeen).length,
    [projectFeedItems],
  );

  if (publicMovieToken) {
    return (
      <PublicMoviePage
        token={publicMovieToken}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
    );
  }

  if (isBlog) {
    return (
      <BlogView
        slug={blogSlug}
        isAuthed={authState === "authed"}
        theme={theme}
        onToggleTheme={toggleTheme}
        onOpenHowItWorks={openHowItWorks}
        onSelectPost={(nextSlug) => openBlog(nextSlug)}
        onBack={closeBlog}
        onSignIn={openSignInFromPublicView}
      />
    );
  }

  if (isHowItWorks) {
    return (
      <HowItWorksView
        isAuthed={authState === "authed"}
        theme={theme}
        onToggleTheme={toggleTheme}
        onOpenBlog={openBlog}
        onBack={closeHowItWorks}
        onSignIn={openSignInFromPublicView}
      />
    );
  }

  if (isLandingPage) {
    return (
      <LoginView
        theme={theme}
        onToggleTheme={toggleTheme}
        isAuthed={authState === "authed"}
        userEmail={userEmail}
        onOpenWorkspace={closeLandingPage}
        onOpenBlog={openBlog}
        onOpenHowItWorks={openHowItWorks}
        onAuthenticated={(email) => {
          identifyAnalyticsUser(email);
          setUserEmail(email);
          setAuthState("authed");
          setIsLandingPage(false);
          if (typeof window !== "undefined") {
            window.history.replaceState(null, "", "/");
            trackPageview("/");
          }
        }}
      />
    );
  }

  const appView = resolveAppView({
    authState,
    projectsLoaded,
    projectsCount: projects.length,
    projectsError,
    selectedId,
    loadedProjectId: detail?.project.id ?? null,
    detailError,
    isAssignedIssuesView: isCrossProjectView,
  });

  if (appView === "loading") {
    return <LoadingSpinner fullScreen />;
  }

  if (appView === "login") {
    return (
      <LoginView
        theme={theme}
        onToggleTheme={toggleTheme}
        onOpenBlog={openBlog}
        onOpenHowItWorks={openHowItWorks}
        onAuthenticated={(email) => {
          identifyAnalyticsUser(email);
          setUserEmail(email);
          setAuthState("authed");
        }}
      />
    );
  }

  const project = activeDetail?.project ?? null;
  const latestDoc = activeDetail?.versions[0]?.content ?? "";
  const openIssues = activeDetail?.issues.filter((i) => i.status === "open") ?? [];
  const myOpenIssuesCount = openIssues.filter((i) =>
    isInUserQueue(i, userEmail),
  ).length;
  const latestLogEvent = activeDetail?.events[0] ?? null;
  const seenLogEventId = project ? seenLogEventIdByProject[project.id] : undefined;
  const hasNewLogEvents = Boolean(
    activeTab !== "events" &&
      latestLogEvent &&
      seenLogEventId &&
      latestLogEvent.id !== seenLogEventId,
  );

  const handleRetryLoad = () => {
    if (projectsError && projects.length === 0) {
      setProjectsError(null);
      setProjectsLoaded(false);
      void loadProjects().catch((err) => {
        const msg =
          err instanceof Error ? err.message : "Failed to load projects";
        setProjectsError(msg);
        setProjectsLoaded(true);
        flash(msg);
      });
      return;
    }
    if (selectedId) {
      setDetailError(null);
      void loadDetail(selectedId, true).catch((err) => {
        const msg =
          err instanceof Error ? err.message : "Failed to load project";
        setDetailError(msg);
        flash(msg);
      });
    }
  };

  const navigateTab = (tab: WorkspaceTab) => {
    setActiveTab(tab);
    setSelectedIssueNumber(null);
    setSelectedDocPage(null);
    setSelectedEventId(null);
    if (tab === "issues") {
      setIssuesTabNavNonce((n) => n + 1);
    }
    if (project) {
      syncUrl(project.slug, tab, null, "push");
      refreshActiveProject(project.id);
    }
  };

  const handleStartStarterChat = async (message: string) => {
    const targetProject =
      project ?? projects.find((p) => p.id === selectedId) ?? null;
    if (!targetProject) return;
    const trimmed = message.trim();
    if (!trimmed) return;
    const projectId = targetProject.id;
    const res = await api.openIssue(projectId, {
      title: deriveStarterChatTitle(trimmed),
      body: trimmed,
      assignee: "bot",
      wakeClaire: true,
    });
    projectMutationVersionRef.current.set(
      projectId,
      (projectMutationVersionRef.current.get(projectId) ?? 0) + 1,
    );
    const createdIssue = {
      ...res.issue,
      isUnread: false,
      lastReadAt: res.issue.createdAt,
    };
    const applyUpdate = (d: ProjectDetail): ProjectDetail => ({
      ...d,
      issues: [
        createdIssue,
        ...d.issues.filter((i) => i.id !== createdIssue.id),
      ],
    });
    setDetail((prev) => (prev ? applyUpdate(prev) : prev));
    updateCachedProjectDetail(detailCacheRef.current, projectId, applyUpdate);
    setActiveTab("issues");
    setSelectedIssueNumber(createdIssue.number);
    syncUrl(targetProject.slug, "issues", createdIssue.number, "push");
    void loadDetail(projectId, false).catch(() => {});
    void loadProjects().catch(() => {});
    const hasWatcher = (activeDetail?.connectedWatchers?.length ?? 0) > 0;
    flash(
      targetProject.status === "paused"
        ? `Opened #${createdIssue.number} (project paused)`
        : hasWatcher || (activeDetail?.agentMembers?.length ?? 0) > 0
          ? `Opened #${createdIssue.number}`
          : `Opened #${createdIssue.number} (no agent connected yet)`,
    );
  };

  const handleSendChatMessage = async (
    body: string,
    opts?: { navigate?: boolean; agentHandle?: string },
  ) => {
    const targetProject =
      project ?? projects.find((p) => p.id === selectedId) ?? null;
    if (!targetProject) return;
    const trimmed = body.trim();
    if (!trimmed) return;
    const projectId = targetProject.id;
    const targetAgent =
      opts?.agentHandle?.trim().toLowerCase() ||
      selectedChatAgentRef.current ||
      "claire";
    const optimisticId = `opt_chat_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    const optimisticMsg: ChatMessage = {
      id: optimisticId,
      projectId,
      userEmail: userEmail ?? "owner",
      agentHandle: targetAgent,
      authorType: "human",
      authorName: userEmail ?? "owner",
      body: trimmed,
      createdAt: now,
    };

    const appendOptimistic = (prev: ProjectDetail): ProjectDetail => ({
      ...prev,
      chatMessages: [...(prev.chatMessages ?? []), optimisticMsg],
      chatUnreadCount: 0,
      chatLastReadAt: Math.max(prev.chatLastReadAt ?? 0, now),
    });
    setDetail((prev) =>
      prev && prev.project.id === projectId ? appendOptimistic(prev) : prev,
    );
    updateCachedProjectDetail(detailCacheRef.current, projectId, appendOptimistic);

    if (opts?.navigate) {
      setActiveTab("chat");
      setSelectedIssueNumber(null);
      syncUrl(targetProject.slug, "chat", null, "push");
    }

    try {
      const res = await api.sendChatMessage(projectId, trimmed, targetAgent);
      const reconcile = (prev: ProjectDetail): ProjectDetail => {
        const existing = (prev.chatMessages ?? []).filter(
          (m) => m.id !== optimisticId && m.id !== res.message.id,
        );
        const nextRuns = res.run
          ? [res.run, ...prev.runs.filter((r) => r.id !== res.run!.id)]
          : prev.runs;
        return {
          ...prev,
          chatMessages: [...existing, res.message],
          chatUnreadCount: 0,
          chatLastReadAt: Math.max(prev.chatLastReadAt ?? 0, res.message.createdAt),
          runs: nextRuns,
        };
      };
      if (res.run) setClockNow(Date.now());
      setDetail((prev) =>
        prev && prev.project.id === projectId ? reconcile(prev) : prev,
      );
      updateCachedProjectDetail(detailCacheRef.current, projectId, reconcile);
      const hasWatcher =
        Boolean(res.run) ||
        (activeDetail?.connectedWatchers?.length ?? 0) > 0;
      if (!hasWatcher) {
        flash("Sent to chat (queued — no agent connected yet)");
      }
    } catch (err) {
      const rollback = (prev: ProjectDetail): ProjectDetail => ({
        ...prev,
        chatMessages: (prev.chatMessages ?? []).filter(
          (m) => m.id !== optimisticId,
        ),
      });
      setDetail((prev) =>
        prev && prev.project.id === projectId ? rollback(prev) : prev,
      );
      updateCachedProjectDetail(detailCacheRef.current, projectId, rollback);
      throw err;
    }
  };

  const handleToggleProjectStatus = async (
    targetProjectId: string,
    nextStatus: "active" | "paused",
  ) => {
    if (togglingPause) return;
    setTogglingPause(true);
    try {
      await api.updateSettings(targetProjectId, { status: nextStatus });
      if (reconnectingWatcherTimerRef.current != null) {
        window.clearTimeout(reconnectingWatcherTimerRef.current);
        reconnectingWatcherTimerRef.current = null;
      }
      if (nextStatus === "active") {
        setReconnectingWatcherProjectId(targetProjectId);
        reconnectingWatcherTimerRef.current = window.setTimeout(() => {
          reconnectingWatcherTimerRef.current = null;
          setReconnectingWatcherProjectId((cur) =>
            cur === targetProjectId ? null : cur,
          );
        }, 10_000);
      } else {
        setReconnectingWatcherProjectId((cur) =>
          cur === targetProjectId ? null : cur,
        );
      }
      await Promise.all([
        loadProjects(),
        selectedId === targetProjectId
          ? loadDetail(targetProjectId, false)
          : Promise.resolve(),
      ]);
      flash(nextStatus === "paused" ? "Project paused" : "Project resumed");
    } catch (err) {
      if (nextStatus === "active" && isProjectLimitError(err)) {
        openBillingModal(
          "Free includes 1 active project. Pause another project or upgrade to Pro to keep multiple projects active.",
        );
      } else {
        flash(
          err instanceof Error
            ? err.message
            : `Could not ${nextStatus === "paused" ? "pause" : "resume"} project`,
        );
      }
    } finally {
      setTogglingPause(false);
    }
  };

  const handleRenameProject = async (nextName: string) => {
    if (!project) return;
    const res = await api.renameProject(project.id, nextName);
    const updatedName = res.project.name;
    const updatedAt = res.project.updatedAt;
    setDetail((prev) =>
      prev && prev.project.id === res.project.id
        ? { ...prev, project: { ...prev.project, name: updatedName, updatedAt } }
        : prev,
    );
    updateCachedProjectDetail(detailCacheRef.current, res.project.id, (cached) => ({
      ...cached,
      project: { ...cached.project, name: updatedName, updatedAt },
    }));
    setProjects((prev) =>
      prev.map((p) =>
        p.id === res.project.id ? { ...p, name: updatedName, updatedAt } : p,
      ),
    );
    setAssignedIssues((prev) =>
      prev.map((item) =>
        item.projectId === res.project.id
          ? { ...item, projectName: updatedName }
          : item,
      ),
    );
    setShowRenameModal(false);
    flash(`Renamed to ${updatedName}`);
    void Promise.all([loadDetail(res.project.id, false), loadProjects()]).catch(
      () => {},
    );
  };

  const openDeleteModal = () => {
    setDeleteConfirmName("");
    setDeleteError(null);
    setShowDeleteModal(true);
  };

  const handleDeleteProject = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!project || deletingProject) return;
    if (deleteConfirmName.trim() !== project.name) return;
    setDeletingProject(true);
    setDeleteError(null);
    const deletedName = project.name;
    try {
      await api.deleteProject(project.id, deleteConfirmName.trim());
      detailCacheRef.current.delete(project.id);
      latestAppliedDetailSeqRef.current.delete(project.id);
      setShowDeleteModal(false);
      setDeleteConfirmName("");
      setDetail(null);
      setDetailError(null);
      setActiveTab("doc");
      setSelectedIssueNumber(null);
      const res = await api.listProjects();
      setProjects(res.projects);
      setAssignedIssues(res.assignedIssues ?? []);
      setProjectsLoaded(true);
      setProjectsError(null);
      const next = res.projects[0] ?? null;
      selectedIdRef.current = next?.id ?? null;
      if (next) {
        hydrateProjectFromCache(next.id);
      }
      setSelectedId(next?.id ?? null);
      if (next) {
        syncUrl(next.slug, "doc", null, "replace");
      } else if (typeof window !== "undefined") {
        window.history.replaceState(null, "", "/");
        trackPageview("/");
      }
      flash(`Deleted ${deletedName}`);
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : "Failed to delete project",
      );
    } finally {
      setDeletingProject(false);
    }
  };

  const openZeroProjectHome = () => {
    setShowMobileMenu(false);
    setShowCommandPalette(false);
    setSelectedDocPage(null);
    setSelectedEventId(null);
    setIsCrossProjectView(false);
    if (typeof window !== "undefined") {
      const current = `${window.location.pathname}${window.location.search}`;
      if (current !== "/") {
        window.history.pushState(null, "", "/");
        trackPageview("/");
      }
      window.scrollTo(0, 0);
    }
  };

  const openCrossProjectView = (
    tab: CrossProjectTab = "highlights",
    opts?: { sharedFileId?: string | null },
  ) => {
    setShowMobileMenu(false);
    setShowCommandPalette(false);
    setSelectedDocPage(null);
    setSelectedEventId(null);
    setInitialSharedFileId(opts?.sharedFileId ?? null);
    setIsCrossProjectView(true);
    setCrossProjectTab(tab);
    if (typeof window !== "undefined") {
      const target =
        tab === "issues"
          ? ASSIGNED_ISSUES_PATH
          : tab === "shared"
            ? SHARED_FILES_PATH
            : HIGHLIGHTS_FEED_PATH;
      const current = `${window.location.pathname}${window.location.search}`;
      if (current !== target) {
        window.history.pushState(null, "", target);
        trackPageview(target);
      }
      window.scrollTo(0, 0);
    }
    void loadProjects().catch(() => {});
    if (tab === "shared") {
      void loadSharedFiles();
    } else {
      void loadUnifiedFeed(unifiedFeedLimitRef.current, {
        showSpinner: !unifiedFeedLoaded,
      });
    }
  };

  const openAssignedIssues = () => openCrossProjectView("issues");

  const handleCrossProjectTabChange = (nextTab: CrossProjectTab) => {
    setCrossProjectTab(nextTab);
    if (typeof window !== "undefined") {
      const target =
        nextTab === "issues"
          ? ASSIGNED_ISSUES_PATH
          : nextTab === "shared"
            ? SHARED_FILES_PATH
            : HIGHLIGHTS_FEED_PATH;
      const current = `${window.location.pathname}${window.location.search}`;
      if (
        current !== target &&
        (nextTab === "issues" ||
          nextTab === "highlights" ||
          nextTab === "shared")
      ) {
        window.history.pushState(null, "", target);
        trackPageview(target);
      }
    }
    if (nextTab === "highlights") {
      void loadUnifiedFeed(unifiedFeedLimitRef.current, {
        showSpinner: !unifiedFeedLoaded,
      });
    } else if (nextTab === "shared") {
      void loadSharedFiles();
    } else {
      void loadProjects().catch(() => {});
    }
  };

  const handleCreateSharedFile = async (input: {
    title: string;
    content: string;
    projectIds: string[];
  }): Promise<SharedFile> => {
    const res = await api.createSharedFile(input);
    setSharedFiles((prev) => [res.sharedFile, ...prev]);
    if (res.wokenProjectIds.length > 0) {
      flash(
        `Created "${res.sharedFile.title}" · notified ${res.wokenProjectIds.length} ${res.wokenProjectIds.length === 1 ? "project" : "projects"}`,
      );
    } else {
      flash(`Created "${res.sharedFile.title}"`);
    }
    if (selectedId && res.sharedFile.projectIds.includes(selectedId)) {
      void loadDetail(selectedId, false).catch(() => {});
    }
    return res.sharedFile;
  };

  const handleUpdateSharedFile = async (
    id: string,
    input: { title: string; content: string },
  ) => {
    const res = await api.updateSharedFile(id, input);
    setSharedFiles((prev) =>
      prev.map((f) => (f.id === id ? res.sharedFile : f)),
    );
    if (res.wokenProjectIds.length > 0) {
      flash(
        `Saved "${res.sharedFile.title}" (v${res.sharedFile.version}) · notified ${res.wokenProjectIds.length} ${res.wokenProjectIds.length === 1 ? "project" : "projects"}`,
      );
    } else {
      flash(`Saved "${res.sharedFile.title}" (v${res.sharedFile.version})`);
    }
    if (selectedId && res.sharedFile.projectIds.includes(selectedId)) {
      void loadDetail(selectedId, false).catch(() => {});
    }
  };

  const handleWakeSharedFile = async (
    id: string,
    input?: { previousContent?: string; previousTitle?: string },
  ) => {
    const res = await api.wakeSharedFile(id, input);
    if (res.wokenProjectIds.length > 0) {
      flash(
        `Woke ${res.wokenProjectIds.length} ${res.wokenProjectIds.length === 1 ? "project" : "projects"} for "${res.sharedFile.title}"`,
      );
    } else {
      flash(`No active projects to wake for "${res.sharedFile.title}"`);
    }
    if (selectedId && res.sharedFile.projectIds.includes(selectedId)) {
      void loadDetail(selectedId, false).catch(() => {});
    }
  };

  const handleDeleteSharedFile = async (id: string) => {
    const existing = sharedFiles.find((f) => f.id === id);
    const res = await api.deleteSharedFile(id);
    setSharedFiles((prev) => prev.filter((f) => f.id !== id));
    if (res.wokenProjectIds.length > 0) {
      flash(
        `Deleted "${existing?.title ?? "shared file"}" · notified ${res.wokenProjectIds.length} ${res.wokenProjectIds.length === 1 ? "project" : "projects"}`,
      );
    } else {
      flash(`Deleted "${existing?.title ?? "shared file"}"`);
    }
    if (selectedId && existing?.projectIds.includes(selectedId)) {
      void loadDetail(selectedId, false).catch(() => {});
    }
  };

  const handleToggleSharedFileProject = async (
    sharedFileId: string,
    projectId: string,
    connect: boolean,
  ) => {
    const projName =
      projects.find((p) => p.id === projectId)?.name ?? "project";
    if (connect) {
      const res = await api.connectSharedFileProject(sharedFileId, projectId);
      setSharedFiles((prev) =>
        prev.map((f) => (f.id === sharedFileId ? res.sharedFile : f)),
      );
      flash(
        res.woken
          ? `Connected to ${projName} (agent notified)`
          : `Connected to ${projName}`,
      );
    } else {
      const res = await api.disconnectSharedFileProject(
        sharedFileId,
        projectId,
      );
      setSharedFiles((prev) =>
        prev.map((f) => (f.id === sharedFileId ? res.sharedFile : f)),
      );
      flash(
        res.woken
          ? `Disconnected from ${projName} (agent notified)`
          : `Disconnected from ${projName}`,
      );
    }
    if (selectedId === projectId) {
      void loadDetail(projectId, false).catch(() => {});
    }
  };

  const handleSetSharedFileProjects = async (
    sharedFileId: string,
    projectIds: string[],
  ) => {
    const res = await api.setSharedFileProjects(sharedFileId, projectIds);
    setSharedFiles((prev) =>
      prev.map((f) => (f.id === sharedFileId ? res.sharedFile : f)),
    );
    const changedCount = res.added.length + res.removed.length;
    if (changedCount === 0) return;
    flash(
      res.wokenProjectIds.length > 0
        ? `Updated connections · notified ${res.wokenProjectIds.length} ${res.wokenProjectIds.length === 1 ? "project" : "projects"}`
        : "Updated connections",
    );
    if (
      selectedId &&
      (res.added.includes(selectedId) || res.removed.includes(selectedId))
    ) {
      void loadDetail(selectedId, false).catch(() => {});
    }
  };

  const handleSelectProject = (
    nextId: string | null,
    targetTab: WorkspaceTab = "doc",
  ) => {
    setIsCrossProjectView(false);
    setDetailError(null);
    selectedIdRef.current = nextId;
    if (nextId && nextId !== detail?.project.id) {
      hydrateProjectFromCache(nextId);
    }
    setSelectedId(nextId);
    setActiveTab(targetTab);
    setSelectedIssueNumber(null);
    setSelectedDocPage(null);
    setSelectedEventId(null);
    setScrollIssueToBottomTarget(null);
    const nextProj = projects.find((p) => p.id === nextId);
    if (nextProj) {
      syncUrl(nextProj.slug, targetTab, null, "push");
    }
  };

  const handleOpenProjectIssue = (
    projectId: string,
    projectSlug: string,
    issueNumber: number,
  ) => {
    const resolvedSlug =
      projects.find((p) => p.id === projectId)?.slug ?? projectSlug;
    setIsCrossProjectView(false);
    setDetailError(null);
    setScrollIssueToBottomTarget(null);
    setSelectedDocPage(null);
    setSelectedEventId(null);
    const isSameProject = projectId === selectedId;
    if (!isSameProject || !detail || detail.project.id !== projectId) {
      selectedIdRef.current = projectId;
      hydrateProjectFromCache(projectId, issueNumber);
      setSelectedId(projectId);
    }
    setActiveTab("issues");
    setSelectedIssueNumber(issueNumber);
    syncUrl(resolvedSlug, "issues", issueNumber, "push");
    if (isSameProject) {
      refreshActiveProject(projectId);
    }
  };

  const handleOpenHighlightChat = (item: HighlightFeedItem) => {
    if (!item.isSeen) {
      handleMarkHighlightsSeen([{ id: item.id, projectId: item.projectId }]);
    }
    const resolvedSlug =
      projects.find((p) => p.id === item.projectId)?.slug ?? item.projectSlug;
    setIsCrossProjectView(false);
    setDetailError(null);
    setScrollIssueToBottomTarget(null);
    setSelectedIssueNumber(null);
    setSelectedDocPage(null);
    setSelectedEventId(null);
    setQuotedChatHighlight(item);
    const rawAuthor = (item.author ?? "").trim().toLowerCase().replace(/^@+/, "");
    const targetProjectMembers =
      (detail?.project.id === item.projectId
        ? detail.agentMembers
        : detailCacheRef.current.get(item.projectId)?.detail.agentMembers) ?? [];
    const matchedAgent =
      rawAuthor && !rawAuthor.includes("@")
        ? targetProjectMembers.find((m) => m.handle.toLowerCase() === rawAuthor)
            ?.handle ?? null
        : null;
    const nextChatAgent =
      matchedAgent ?? targetProjectMembers[0]?.handle ?? "claire";
    setSelectedChatAgent(nextChatAgent);
    selectedChatAgentRef.current = nextChatAgent;
    const isSameProject = item.projectId === selectedId;
    if (!isSameProject || !detail || detail.project.id !== item.projectId) {
      selectedIdRef.current = item.projectId;
      hydrateProjectFromCache(item.projectId);
      setSelectedId(item.projectId);
    }
    setActiveTab("chat");
    syncUrl(resolvedSlug, "chat", null, "push");
    if (isSameProject) {
      refreshActiveProject(item.projectId);
    }
    if (nextChatAgent !== "claire") {
      void api
        .getChat(item.projectId, 80, nextChatAgent)
        .then((chatState) => {
          if (
            selectedIdRef.current !== item.projectId ||
            selectedChatAgentRef.current !== nextChatAgent
          ) {
            return;
          }
          const applyChat = (prev: ProjectDetail): ProjectDetail => ({
            ...prev,
            chatMessages: chatState.messages,
            chatUnreadCount: chatState.unreadCount,
            chatLastReadAt: chatState.lastReadAt,
          });
          setDetail((prev) =>
            prev && prev.project.id === item.projectId ? applyChat(prev) : prev,
          );
          updateCachedProjectDetail(detailCacheRef.current, item.projectId, applyChat);
        })
        .catch(() => {});
    }
  };

  const handleOpenHighlightItem = (item: HighlightFeedItem) => {
    if (!item.isSeen) {
      handleMarkHighlightsSeen([{ id: item.id, projectId: item.projectId }]);
    }
    const target = resolveHighlightClickTarget(item);
    if (target.kind === "issue") {
      handleOpenProjectIssue(
        target.projectId,
        target.projectSlug,
        target.issueNumber,
      );
      return;
    }
    handleOpenHighlightChat(item);
  };

  const handleJumpToIssue = (target: AssignedIssueSummary) => {
    const resolvedSlug =
      projects.find((p) => p.id === target.projectId)?.slug ??
      target.projectSlug;
    setIsCrossProjectView(false);
    setDetailError(null);
    setSelectedDocPage(null);
    setSelectedEventId(null);
    setScrollIssueToBottomTarget({
      projectSlug: resolvedSlug,
      issueNumber: target.number,
      nonce: ++scrollIssueToBottomNonceRef.current,
    });
    const isSameProject = target.projectId === selectedId;
    if (!isSameProject || !detail || detail.project.id !== target.projectId) {
      selectedIdRef.current = target.projectId;
      hydrateProjectFromCache(target.projectId, target.number);
      setSelectedId(target.projectId);
    }
    setActiveTab("issues");
    setSelectedIssueNumber(target.number);
    syncUrl(resolvedSlug, "issues", target.number, "push");
    if (isSameProject) {
      refreshActiveProject(target.projectId);
    }
  };

  const handleOpenAssignedIssue = (target: AssignedIssueSummary) => {
    handleJumpToIssue(target);
  };

  const handleToggleNotifications = async () => {
    if (pushBusy) return;
    if (pushState === "ios_install_required") {
      flash("Add to Home Screen to enable app notifications");
      return;
    }
    if (pushState === "denied") {
      flash("Notifications are blocked in your browser settings");
      return;
    }
    setPushBusy(true);
    try {
      if (pushState === "enabled") {
        const next = await disablePushNotifications();
        setPushState(next);
        flash("Notifications off");
      } else {
        const res = await enablePushNotifications();
        setPushState(res.state);
        if (res.state === "enabled") {
          flash("Notifications enabled");
        } else if (res.state === "denied") {
          flash("Notifications blocked in browser settings");
        } else if (res.state === "ios_install_required") {
          flash("Add to Home Screen to enable app notifications");
        } else if (res.error) {
          flash(res.error);
        }
      }
    } catch (err) {
      flash(
        err instanceof Error
          ? err.message
          : "Could not update notification settings",
      );
    } finally {
      setPushBusy(false);
    }
  };

  const handleInstallApp = async () => {
    if (!installPrompt) return;
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setInstallPrompt(null);
      }
    } catch {
      // ignore dismissed or unavailable prompt
    }
  };

  const handleDownloadAccountData = async () => {
    if (downloadingData) return;
    setDownloadingData(true);
    try {
      const { blob, filename } = await api.exportAccountData();
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      flash("Data export downloaded (tokens & secrets excluded)");
    } catch (err) {
      flash(
        err instanceof Error
          ? err.message
          : "Could not download your data right now",
      );
    } finally {
      setDownloadingData(false);
    }
  };

  const handleLogout = async () => {
    setShowMobileMenu(false);
    setShowCommandPalette(false);
    await disablePushNotifications().catch(() => undefined);
    void syncAppBadge(0);
    syncFaviconDot(false);
    await api.logout();
    resetAnalyticsUser();
    detailCacheRef.current.clear();
    prefetchInFlightRef.current.clear();
    pendingRepliesRef.current.clear();
    pendingAcknowledgesRef.current.clear();
    pendingSnoozesRef.current.clear();
    projectMutationVersionRef.current.clear();
    projectsMutationVersionRef.current += 1;
    latestAppliedProjectsSeqRef.current = 0;
    latestAppliedDetailSeqRef.current.clear();
    setAuthState("anon");
    setUserEmail(null);
    setProjects([]);
    setAssignedIssues([]);
    setProjectsLoaded(false);
    setProjectsError(null);
    setSelectedId(null);
    setRecentProjectIds([]);
    setDetail(null);
    setDetailError(null);
    setActiveTab("doc");
    setSelectedIssueNumber(null);
    setSelectedDocPage(null);
    setSelectedEventId(null);
    setIsCrossProjectView(false);
    setCrossProjectTab("highlights");
    setUnifiedFeedItems([]);
    setUnifiedFeedLoaded(false);
    setUnifiedFeedHasMore(false);
    setUnifiedFeedLimit(60);
    setUnifiedFeedError(null);
    setScrollIssueToBottomTarget(null);
    if (typeof window !== "undefined") {
      window.history.replaceState(null, "", "/");
    }
  };

  const isMobileIssueDetail =
    activeTab === "issues" &&
    selectedIssueNumber != null &&
    !isCrossProjectView &&
    appView === "workspace" &&
    Boolean(activeDetail && project);

  return (
    <div className="h-dvh flex flex-col bg-white text-[#0a0a0a] dark:bg-[#0a0a0a] dark:text-neutral-100 overflow-hidden">
      {/* Header */}
      <header
        className={`h-12 sm:h-14 px-3.5 sm:px-6 items-center justify-between gap-2 sm:gap-4 shrink-0 border-b border-neutral-100 dark:border-neutral-800/80 select-none sm:flex ${
          isMobileIssueDetail ? "hidden" : "flex"
        }`}
      >
        <div className="flex items-center gap-1.5 sm:gap-3 min-w-0 flex-1">
          <a
            href={projects.length === 0 ? "/" : HIGHLIGHTS_FEED_PATH}
            onClick={(e) => {
              if (
                !e.metaKey &&
                !e.ctrlKey &&
                !e.shiftKey &&
                !e.altKey &&
                e.button === 0
              ) {
                e.preventDefault();
                if (projects.length === 0) {
                  openZeroProjectHome();
                } else {
                  openCrossProjectView("highlights");
                }
              }
            }}
            title={
              projects.length === 0
                ? "Home"
                : "Highlights feed & all projects"
            }
            className="text-[15px] sm:text-lg font-semibold tracking-tight shrink-0 min-h-[40px] inline-flex items-center hover:opacity-75 active:opacity-60 transition-opacity cursor-pointer"
          >
            declare
          </a>
          <span className="text-neutral-300 dark:text-neutral-700 shrink-0">
            /
          </span>

          <ProjectSwitcher
            projects={projects}
            selectedId={selectedId}
            isCrossProjectView={isCrossProjectView}
            onSelectProject={handleSelectProject}
            onSelectAllProjects={() => openCrossProjectView("highlights")}
            onCreateProject={() => setShowNewModal(true)}
          />

          <div className="flex items-center gap-0.5 shrink-0">
            {project && isProjectAdmin && (
              <button
                type="button"
                onClick={() => setShowRenameModal(true)}
                className="hidden sm:inline-flex items-center justify-center p-1.5 rounded-full text-neutral-400 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors cursor-pointer shrink-0"
                title="Rename project"
                aria-label="Rename project"
              >
                <Pencil className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={() => setShowNewModal(true)}
              className="hidden sm:inline-flex items-center justify-center p-1.5 rounded-full text-neutral-400 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors cursor-pointer shrink-0"
              title="New project"
              aria-label="New project"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>

          {project && activeDetail && (
            <div className="hidden sm:flex items-center gap-1.5 ml-1 shrink-0">
              {isProjectAdmin && project.status !== "killed" && (
                <button
                  type="button"
                  disabled={togglingPause}
                  onClick={() =>
                    void handleToggleProjectStatus(
                      project.id,
                      project.status === "paused" ? "active" : "paused",
                    )
                  }
                  title={
                    project.status === "paused"
                      ? "Resume project"
                      : "Pause project"
                  }
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer disabled:opacity-40 shrink-0 ${
                    project.status === "paused"
                      ? "border-amber-300/90 bg-amber-50/70 text-amber-800 hover:bg-amber-100/80 dark:border-amber-700/70 dark:bg-amber-950/30 dark:text-amber-200 dark:hover:bg-amber-950/50"
                      : "border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white hover:border-neutral-400 dark:hover:border-neutral-600"
                  }`}
                >
                  {project.status === "paused" ? (
                    <>
                      <Play className="w-3 h-3 shrink-0" />
                      <span>{togglingPause ? "Resuming…" : "Resume"}</span>
                    </>
                  ) : (
                    <>
                      <Pause className="w-3 h-3 shrink-0" />
                      <span>{togglingPause ? "Pausing…" : "Pause"}</span>
                    </>
                  )}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Desktop header actions */}
        <div className="hidden sm:flex items-center gap-1.5 shrink-0">
          {project && (
            <>
              {detail && (
                <>
                  <button
                    data-tour="header-vault"
                    onClick={() => navigateTab("vault")}
                    className={`p-2 rounded-full transition-colors cursor-pointer ${
                      activeTab === "vault"
                        ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                        : "text-neutral-400 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-900"
                    }`}
                    title="Vault"
                    aria-label="Vault"
                  >
                    <KeyRound className="w-4 h-4" />
                  </button>

                  <button
                    onClick={() => setShowCollaboratorsModal(true)}
                    className="relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-neutral-400 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors cursor-pointer"
                    title={
                      (activeDetail?.connectedWatchers?.length ?? 0) > 0
                        ? `Members (${detail.members.length + (detail.agentMembers?.length ?? 0)}) · Agent connected`
                        : `Members (${detail.members.length + (detail.agentMembers?.length ?? 0)})`
                    }
                    aria-label={`Members (${detail.members.length + (detail.agentMembers?.length ?? 0)})`}
                  >
                    <Users className="w-4 h-4" />
                    {detail.members.length + (detail.agentMembers?.length ?? 0) > 1 && (
                      <span className="text-xs font-mono">
                        {detail.members.length + (detail.agentMembers?.length ?? 0)}
                      </span>
                    )}
                    {project && project.status === "active" && activeDetail && (
                      <span
                        aria-hidden="true"
                        className={`absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full ${
                          (activeDetail.connectedWatchers?.length ?? 0) > 0
                            ? "bg-emerald-500"
                            : isWaitingForWatcher
                              ? "bg-neutral-400 animate-pulse"
                              : "bg-amber-500"
                        }`}
                      />
                    )}
                  </button>

                  <button
                    onClick={() => setShowMovieModal(true)}
                    className="p-2 rounded-full text-neutral-400 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors cursor-pointer"
                    title="Download project movie"
                    aria-label="Download project movie"
                  >
                    <Film className="w-4 h-4" />
                  </button>
                </>
              )}

              <button
                type="button"
                onClick={() => {
                  setActiveTab("doc");
                  setSelectedIssueNumber(null);
                  setShowTour(true);
                }}
                className="p-2 rounded-full text-neutral-400 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors cursor-pointer"
                title="Take a quick UI tour"
                aria-label="Take a quick UI tour"
              >
                <HelpCircle className="w-4 h-4" />
              </button>

              {isProjectAdmin && (
                <button
                  onClick={openDeleteModal}
                  className="p-2 rounded-full text-neutral-400 hover:text-red-600 hover:bg-neutral-100 dark:hover:text-red-400 dark:hover:bg-neutral-900 transition-colors cursor-pointer"
                  title="Delete project"
                  aria-label="Delete project"
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}

              <span
                aria-hidden="true"
                className="h-4 w-px bg-neutral-200 dark:bg-neutral-800 mx-1"
              />
            </>
          )}

          {!project && (
            <button
              type="button"
              onClick={() => setShowCollaboratorsModal(true)}
              className="relative p-2 rounded-full text-neutral-400 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors cursor-pointer"
              title="Members & API"
              aria-label="Members & API"
            >
              <Users className="w-4 h-4" />
              {projects.some(
                (p) => p.status === "active" && p.viewerRole === "admin",
              ) && (
                <span
                  aria-hidden="true"
                  className={`absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full ${
                    projects.some(
                      (p) =>
                        p.status === "active" &&
                        p.viewerRole === "admin" &&
                        Boolean(p.activeWatcher),
                    )
                      ? "bg-emerald-500"
                      : "bg-amber-500"
                  }`}
                />
              )}
            </button>
          )}

          <a
            href={ASSIGNED_ISSUES_PATH}
            onClick={(e) => {
              if (
                !e.metaKey &&
                !e.ctrlKey &&
                !e.shiftKey &&
                !e.altKey &&
                e.button === 0
              ) {
                e.preventDefault();
                openAssignedIssues();
              }
            }}
            aria-current={
              isCrossProjectView && crossProjectTab === "issues"
                ? "page"
                : undefined
            }
            title={
              totalUnreadAssignedCount > 0
                ? `Assigned to you across projects (${totalUnreadAssignedCount} unread · ${mergedAssignedIssues.length} open)`
                : `Assigned to you across projects (${mergedAssignedIssues.length} open)`
            }
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-full text-xs font-medium transition-colors cursor-pointer shrink-0 ${
              isCrossProjectView && crossProjectTab === "issues"
                ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                : "border border-neutral-200/80 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-900"
            }`}
          >
            {totalUnreadAssignedCount > 0 && (
              <span
                aria-hidden="true"
                className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"
              />
            )}
            <CircleDot className="w-3.5 h-3.5 shrink-0" />
            <span className="whitespace-nowrap">My issues</span>
            {mergedAssignedIssues.length > 0 && (
              <span
                className={`font-mono text-[11px] tabular-nums leading-none ${
                  isCrossProjectView && crossProjectTab === "issues"
                    ? "opacity-80"
                    : "text-neutral-900 dark:text-neutral-100"
                }`}
              >
                {mergedAssignedIssues.length}
              </span>
            )}
          </a>

          {installPrompt && (
            <button
              onClick={() => void handleInstallApp()}
              className="p-2 rounded-full text-neutral-400 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors cursor-pointer"
              title="Install declare app"
              aria-label="Install declare app"
            >
              <Download className="w-4 h-4" />
            </button>
          )}

          {pushState !== "unsupported" && (
            <button
              onClick={() => void handleToggleNotifications()}
              disabled={pushBusy}
              className={`p-2 rounded-full transition-colors cursor-pointer disabled:opacity-50 ${
                pushState === "enabled"
                  ? "text-neutral-900 hover:bg-neutral-100 dark:text-neutral-100 dark:hover:bg-neutral-900"
                  : "text-neutral-400 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-900"
              }`}
              title={
                pushState === "enabled"
                  ? "Notifications on — click to turn off"
                  : pushState === "denied"
                    ? "Notifications blocked in browser settings"
                    : pushState === "ios_install_required"
                      ? "Add to Home Screen to enable notifications"
                      : "Enable notifications & app badge"
              }
              aria-label={
                pushState === "enabled"
                  ? "Turn off notifications"
                  : "Enable notifications"
              }
            >
              {pushState === "enabled" ? (
                <BellRing className="w-4 h-4" />
              ) : pushState === "denied" ? (
                <BellOff className="w-4 h-4" />
              ) : (
                <Bell className="w-4 h-4" />
              )}
            </button>
          )}

          {billingStatus?.stripeConfigured && (
            <button
              onClick={() => openBillingModal()}
              className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1.5 border text-neutral-600 border-neutral-200/80 hover:text-black hover:bg-neutral-100 dark:text-neutral-300 dark:border-neutral-800 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors cursor-pointer"
              title={`Plan: ${billingStatus.planName}`}
              aria-label={`Plan: ${billingStatus.planName}`}
            >
              <CreditCard className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden md:inline text-xs font-mono whitespace-nowrap">
                {billingStatus.planName}
              </span>
            </button>
          )}

          <a
            href={LANDING_PAGE_PATH}
            onClick={(e) => {
              if (
                !e.metaKey &&
                !e.ctrlKey &&
                !e.shiftKey &&
                !e.altKey &&
                e.button === 0
              ) {
                e.preventDefault();
                openLandingPage();
              }
            }}
            className="p-2 rounded-full text-neutral-400 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors cursor-pointer"
            title="Landing page"
            aria-label="Landing page"
          >
            <Home className="w-4 h-4" />
          </a>

          <button
            onClick={toggleTheme}
            className="p-2 rounded-full text-neutral-400 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors cursor-pointer"
            title={theme === "dark" ? "Light mode" : "Dark mode"}
            aria-label={theme === "dark" ? "Light mode" : "Dark mode"}
          >
            {theme === "dark" ? (
              <Sun className="w-4 h-4" />
            ) : (
              <Moon className="w-4 h-4" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void handleDownloadAccountData()}
            disabled={downloadingData}
            className="p-2 rounded-full text-neutral-400 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors cursor-pointer disabled:opacity-50"
            title={
              downloadingData
                ? "Downloading your data…"
                : "Download all your data (excludes tokens & secrets)"
            }
            aria-label="Download all your data"
          >
            {downloadingData ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <FileDown className="w-4 h-4" />
            )}
          </button>

          <button
            onClick={() => void handleLogout()}
            className="p-2 rounded-full text-neutral-400 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors cursor-pointer"
            title={
              userEmail
                ? `Sign out (${formatUserHandle(userEmail)})`
                : "Sign out"
            }
            aria-label="Sign out"
          >
            <LogOut className="w-4 h-4" />
          </button>
        </div>

        {/* Mobile quick actions + bottom action sheet */}
        <div className="flex items-center gap-0.5 sm:hidden shrink-0 -mr-1.5">
          <button
            type="button"
            onClick={() => setShowCollaboratorsModal(true)}
            className="relative p-2 rounded-full text-neutral-400 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-900 transition-colors cursor-pointer"
            title={project ? "Members" : "Members & API"}
            aria-label={project ? "Members" : "Members & API"}
          >
            <Users className="w-4 h-4" />
            {project && project.status === "active" && activeDetail ? (
              <span
                aria-hidden="true"
                className={`absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full ${
                  (activeDetail.connectedWatchers?.length ?? 0) > 0
                    ? "bg-emerald-500"
                    : isWaitingForWatcher
                      ? "bg-neutral-400 animate-pulse"
                      : "bg-amber-500"
                }`}
              />
            ) : !project &&
              projects.some(
                (p) => p.status === "active" && p.viewerRole === "admin",
              ) ? (
              <span
                aria-hidden="true"
                className={`absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full ${
                  projects.some(
                    (p) =>
                      p.status === "active" &&
                      p.viewerRole === "admin" &&
                      Boolean(p.activeWatcher),
                  )
                    ? "bg-emerald-500"
                    : "bg-amber-500"
                }`}
              />
            ) : null}
          </button>

          <a
            href={ASSIGNED_ISSUES_PATH}
            onClick={(e) => {
              if (
                !e.metaKey &&
                !e.ctrlKey &&
                !e.shiftKey &&
                !e.altKey &&
                e.button === 0
              ) {
                e.preventDefault();
                openAssignedIssues();
              }
            }}
            aria-current={
              isCrossProjectView && crossProjectTab === "issues"
                ? "page"
                : undefined
            }
            title="Issues assigned to you across projects"
            aria-label={`My issues (${mergedAssignedIssues.length})`}
            className={`inline-flex items-center justify-center gap-1 h-8 min-w-[36px] rounded-full transition-[colors,transform] active:scale-95 cursor-pointer shrink-0 ${
              mergedAssignedIssues.length > 0 || totalUnreadAssignedCount > 0
                ? "px-2.5"
                : "px-2"
            } ${
              isCrossProjectView && crossProjectTab === "issues"
                ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                : "text-neutral-500 hover:text-black active:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:active:bg-neutral-900"
            }`}
          >
            {totalUnreadAssignedCount > 0 && (
              <span
                aria-hidden="true"
                className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0"
              />
            )}
            <CircleDot className="w-[18px] h-[18px] shrink-0" />
            {mergedAssignedIssues.length > 0 && (
              <span className="text-xs font-mono tabular-nums leading-none">
                {mergedAssignedIssues.length}
              </span>
            )}
          </a>

          {((project && (project.status === "active" || projects.length > 1)) ||
            (isCrossProjectView && projects.length > 0)) && (
            <button
              type="button"
              data-tour="ask-claire"
              onClick={() => {
                setShowMobileMenu(false);
                setShowCommandPalette(true);
              }}
              className="inline-flex items-center justify-center w-10 h-10 rounded-full text-neutral-500 hover:text-black active:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:active:bg-neutral-900 active:scale-95 transition-[colors,transform] cursor-pointer"
              title="Switch tabs, projects, or ask agent"
              aria-label="Switch tabs, projects, or ask agent"
            >
              <MessageSquare className="w-[18px] h-[18px]" />
            </button>
          )}

          <div className="relative" ref={mobileMenuRef}>
          <button
            type="button"
            onClick={() => setShowMobileMenu((v) => !v)}
            className="inline-flex items-center justify-center w-10 h-10 rounded-full text-neutral-500 hover:text-black active:bg-neutral-100 dark:text-neutral-400 dark:hover:text-white dark:active:bg-neutral-900 active:scale-95 transition-[colors,transform] cursor-pointer"
            title="Project & account menu"
            aria-label="Project and account menu"
            aria-expanded={showMobileMenu}
            aria-haspopup="menu"
          >
            <MoreHorizontal className="w-[18px] h-[18px]" />
          </button>

          {showMobileMenu && (
            <div
              className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end justify-center sm:hidden"
              onClick={(e) => {
                if (e.target === e.currentTarget) setShowMobileMenu(false);
              }}
            >
              <div
                role="menu"
                className="animate-sheet-up w-full max-w-lg rounded-t-3xl bg-white dark:bg-[#141414] border-t border-neutral-200 dark:border-neutral-800 shadow-2xl flex flex-col max-h-[82dvh]"
              >
                <div className="pt-2.5 pb-1 flex justify-center shrink-0">
                  <span
                    aria-hidden="true"
                    className="w-9 h-1 rounded-full bg-neutral-300 dark:bg-neutral-700"
                  />
                </div>
                <div className="overflow-y-auto overscroll-y-contain px-2 pt-1 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowMobileMenu(false);
                      setShowNewModal(true);
                    }}
                    className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer"
                  >
                    <Plus className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                    <span>New project</span>
                  </button>

                  {project && detail && (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowMobileMenu(false);
                          navigateTab("vault");
                        }}
                        className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer"
                      >
                        <KeyRound className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                        <span>Vault</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowMobileMenu(false);
                          setShowMovieModal(true);
                        }}
                        className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer"
                      >
                        <Film className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                        <span>Project movie</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowMobileMenu(false);
                          setShowCollaboratorsModal(true);
                        }}
                        className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center justify-between gap-3 cursor-pointer"
                      >
                        <span className="flex items-center gap-3">
                          <Users className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                          <span>Members</span>
                        </span>
                        {detail.members.length + (detail.agentMembers?.length ?? 0) > 1 && (
                          <span className="text-xs font-mono text-neutral-400">
                            {detail.members.length + (detail.agentMembers?.length ?? 0)}
                          </span>
                        )}
                      </button>

                      {isProjectAdmin && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setShowMobileMenu(false);
                            setShowRenameModal(true);
                          }}
                          className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer"
                        >
                          <Pencil className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                          <span>Rename project</span>
                        </button>
                      )}
                    </>
                  )}

                  {installPrompt && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowMobileMenu(false);
                        void handleInstallApp();
                      }}
                      className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer"
                    >
                      <Download className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                      <span>Install app</span>
                    </button>
                  )}

                  {pushState !== "unsupported" && (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={pushBusy}
                      onClick={() => {
                        setShowMobileMenu(false);
                        void handleToggleNotifications();
                      }}
                      className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer disabled:opacity-50"
                    >
                      {pushState === "enabled" ? (
                        <BellRing className="w-[18px] h-[18px] text-neutral-900 dark:text-neutral-100 shrink-0" />
                      ) : pushState === "denied" ? (
                        <BellOff className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                      ) : (
                        <Bell className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                      )}
                      <span>
                        {pushState === "enabled"
                          ? "Notifications on"
                          : pushState === "denied"
                            ? "Notifications blocked"
                            : "Enable notifications"}
                      </span>
                    </button>
                  )}

                  {!project && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowMobileMenu(false);
                        setShowCollaboratorsModal(true);
                      }}
                      className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer"
                    >
                      <Users className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                      <span>Members &amp; API</span>
                    </button>
                  )}

                  {billingStatus?.stripeConfigured && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowMobileMenu(false);
                        openBillingModal();
                      }}
                      className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer"
                    >
                      <CreditCard className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                      <span>Plan ({billingStatus.planName})</span>
                    </button>
                  )}

                  {project && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setShowMobileMenu(false);
                        setActiveTab("doc");
                        setSelectedIssueNumber(null);
                        setShowTour(true);
                      }}
                      className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer"
                    >
                      <HelpCircle className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                      <span>UI tour</span>
                    </button>
                  )}

                  <a
                    href={LANDING_PAGE_PATH}
                    role="menuitem"
                    onClick={(e) => {
                      if (
                        !e.metaKey &&
                        !e.ctrlKey &&
                        !e.shiftKey &&
                        !e.altKey &&
                        e.button === 0
                      ) {
                        e.preventDefault();
                        setShowMobileMenu(false);
                        openLandingPage();
                      }
                    }}
                    className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer"
                  >
                    <Home className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                    <span>Landing page</span>
                  </a>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setShowMobileMenu(false);
                      toggleTheme();
                    }}
                    className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer"
                  >
                    {theme === "dark" ? (
                      <Sun className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                    ) : (
                      <Moon className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                    )}
                    <span>{theme === "dark" ? "Light mode" : "Dark mode"}</span>
                  </button>

                  {project && isProjectAdmin && (
                    <>
                      <div className="my-1.5 border-t border-neutral-100 dark:border-neutral-800" />
                      {project.status !== "killed" && (
                        <button
                          type="button"
                          role="menuitem"
                          disabled={togglingPause}
                          onClick={() => {
                            setShowMobileMenu(false);
                            void handleToggleProjectStatus(
                              project.id,
                              project.status === "paused" ? "active" : "paused",
                            );
                          }}
                          className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer disabled:opacity-40"
                        >
                          {project.status === "paused" ? (
                            <Play className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                          ) : (
                            <Pause className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                          )}
                          <span>
                            {project.status === "paused"
                              ? "Resume project"
                              : "Pause project"}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setShowMobileMenu(false);
                          openDeleteModal();
                        }}
                        className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-red-600 dark:text-red-400 active:bg-red-50 dark:active:bg-red-950/40 flex items-center gap-3 cursor-pointer"
                      >
                        <Trash2 className="w-[18px] h-[18px] shrink-0" />
                        <span>Delete project</span>
                      </button>
                    </>
                  )}

                  <div className="my-1.5 border-t border-neutral-100 dark:border-neutral-800" />
                  <button
                    type="button"
                    role="menuitem"
                    disabled={downloadingData}
                    onClick={() => {
                      setShowMobileMenu(false);
                      void handleDownloadAccountData();
                    }}
                    className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer disabled:opacity-50"
                  >
                    {downloadingData ? (
                      <Loader2 className="w-[18px] h-[18px] text-neutral-400 animate-spin shrink-0" />
                    ) : (
                      <FileDown className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                    )}
                    <span>
                      {downloadingData ? "Downloading data…" : "Download my data"}
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleLogout()}
                    className="w-full min-h-[48px] px-4 rounded-xl text-left text-[15px] text-neutral-800 dark:text-neutral-100 active:bg-neutral-100 dark:active:bg-neutral-800/80 flex items-center gap-3 cursor-pointer"
                  >
                    <LogOut className="w-[18px] h-[18px] text-neutral-400 shrink-0" />
                    <span className="truncate">
                      {userEmail
                        ? `Sign out (${formatUserHandle(userEmail)})`
                        : "Sign out"}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          )}
          </div>
        </div>
      </header>

      {project &&
        activeDetail &&
        project.status === "paused" && (
          <div className="px-4 py-2 bg-neutral-100/80 dark:bg-neutral-900/80 border-b border-neutral-200/80 dark:border-neutral-800 flex items-center justify-center gap-3 text-xs flex-wrap shrink-0">
            <span className="inline-flex items-center gap-2 text-neutral-700 dark:text-neutral-300">
              <Pause className="w-3.5 h-3.5 text-neutral-500 dark:text-neutral-400 shrink-0" />
              Project paused — agents, schedules, and webhooks won&apos;t run.
            </span>
            {isProjectAdmin && (
              <button
                type="button"
                disabled={togglingPause}
                onClick={() =>
                  void handleToggleProjectStatus(project.id, "active")
                }
                className="px-3 py-1.5 sm:px-2.5 sm:py-1 rounded-full font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 active:scale-95 transition-[opacity,transform] cursor-pointer disabled:opacity-40 shrink-0"
              >
                {togglingPause ? "Resuming…" : "Resume"}
              </button>
            )}
          </div>
        )}

      {project &&
        activeDetail &&
        project.status === "active" &&
        (activeDetail.connectedWatchers?.length ?? 0) === 0 &&
        (isWaitingForWatcher ? (
          <div className="px-4 py-2 bg-neutral-50/90 dark:bg-neutral-900/60 border-b border-neutral-200/80 dark:border-neutral-800/80 flex items-center justify-center gap-3 text-xs flex-wrap shrink-0">
            <span className="inline-flex items-center gap-2 text-neutral-600 dark:text-neutral-300">
              <Loader2
                className="w-3.5 h-3.5 animate-spin text-neutral-500 dark:text-neutral-400 shrink-0"
                aria-hidden="true"
              />
              Checking for a connected agent…
            </span>
          </div>
        ) : (
          <div className="px-4 py-2 bg-amber-50/70 dark:bg-amber-950/20 border-b border-amber-200/80 dark:border-amber-900/50 flex items-center justify-center gap-3 text-xs flex-wrap shrink-0">
            <span className="inline-flex items-center gap-2 text-amber-900 dark:text-amber-200">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0" />
              {isProjectAdmin
                ? "No agent is currently connected — edits and replies will queue until you connect one."
                : "No orchestrator is connected to this project yet — edits and replies will queue for the project admin's agent."}
            </span>
            {isProjectAdmin && (
              <button
                type="button"
                onClick={() => setShowCollaboratorsModal(true)}
                className="px-3 py-1.5 sm:px-2.5 sm:py-1 rounded-full font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 active:scale-95 transition-[opacity,transform] cursor-pointer shrink-0"
              >
                Connect agent
              </button>
            )}
          </div>
        ))}

      {/* Floating minimal toast */}
      {statusNotice && (
        <div className="fixed bottom-20 left-1/2 -translate-x-1/2 sm:bottom-4 sm:left-auto sm:translate-x-0 sm:right-4 z-50 px-3.5 py-2 rounded-full bg-neutral-950 text-white dark:bg-white dark:text-[#0a0a0a] text-xs font-mono shadow-md pointer-events-none whitespace-nowrap">
          {statusNotice}
        </div>
      )}

      {/* Workspace */}
      {appView === "workspace_loading" ? (
        <LoadingSpinner />
      ) : appView === "workspace_error" ? (
        <div className="flex-1 flex items-center justify-center p-8">
          <div className="max-w-sm text-center space-y-4">
            <p className="text-sm text-neutral-500 dark:text-neutral-400">
              {detailError || projectsError || "Could not load project."}
            </p>
            <button
              type="button"
              onClick={handleRetryLoad}
              className="inline-flex items-center px-4 py-2 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity cursor-pointer"
            >
              Try again
            </button>
          </div>
        </div>
      ) : appView === "assigned_issues" ? (
        <AssignedIssuesPage
          view={crossProjectTab}
          onViewChange={handleCrossProjectTabChange}
          feedItems={mergedUnifiedFeedItems}
          feedLoading={unifiedFeedLoading && !unifiedFeedLoaded}
          feedError={unifiedFeedError}
          feedHasMore={unifiedFeedHasMore}
          feedLoadingMore={unifiedFeedLoadingMore}
          onRetryFeed={() =>
            void loadUnifiedFeed(unifiedFeedLimitRef.current, {
              showSpinner: true,
            })
          }
          onLoadMoreFeed={() => {
            const nextLimit = Math.min(240, unifiedFeedLimit + 40);
            setUnifiedFeedLimit(nextLimit);
            void loadUnifiedFeed(nextLimit, { loadingMore: true });
          }}
          onOpenFeedProject={(targetProjectId, tab) =>
            handleSelectProject(targetProjectId, tab ?? "doc")
          }
          onOpenFeedItem={handleOpenHighlightItem}
          onDiscussFeedItem={handleOpenHighlightChat}
          onPrefetchFeedItem={(item) =>
            prefetchProjectDetail(
              item.projectId,
              item.issueNumber ?? item.issueNumbers?.[0] ?? null,
            )
          }
          onMarkHighlightsSeen={handleMarkHighlightsSeen}
          onFlushHighlightsSeenKeepalive={handleFlushHighlightsSeenKeepalive}
          liveActivity={crossProjectLiveActivity}
          onOpenLiveIssue={(projectId, projectSlug, issueNumber) =>
            handleOpenProjectIssue(projectId, projectSlug, issueNumber)
          }
          onPrefetchLiveLine={(line) =>
            prefetchProjectDetail(line.projectId, line.issueNumber)
          }
          issues={mergedAssignedIssues}
          projects={projects}
          projectsCount={projects.length}
          activeProjectsCount={projects.filter((p) => p.status === "active").length}
          shortcutLabel={shortcutLabel}
          onOpenIssue={handleOpenAssignedIssue}
          onOpenProject={(targetProjectId) =>
            handleSelectProject(targetProjectId)
          }
          onToggleProjectStatus={handleToggleProjectStatus}
          onPrefetchIssue={(issue) =>
            prefetchProjectDetail(issue.projectId, issue.number)
          }
          onCopyLink={(issue) =>
            flash(`Copied link to ${issue.projectName} #${issue.number}`)
          }
          onAcknowledgeIssue={(issue) =>
            handleAcknowledgeIssue(issue.projectId, issue.id)
          }
          onSnoozeIssue={(issue, snoozedUntil) =>
            handleSnoozeIssue(issue.projectId, issue.id, snoozedUntil)
          }
          onMarkAllRead={handleMarkAllAssignedIssuesRead}
          onNewProject={() => setShowNewModal(true)}
          onOpenBroadcast={() => setShowCommandPalette(true)}
          sharedFiles={sharedFiles}
          sharedFilesLoading={sharedFilesLoading}
          initialSharedFileId={initialSharedFileId}
          onCreateSharedFile={handleCreateSharedFile}
          onUpdateSharedFile={handleUpdateSharedFile}
          onWakeSharedFile={handleWakeSharedFile}
          onDeleteSharedFile={handleDeleteSharedFile}
          onToggleSharedFileProject={handleToggleSharedFileProject}
          onSetSharedFileProjects={handleSetSharedFileProjects}
        />
      ) : appView === "workspace_empty" || !activeDetail || !project ? (
        <div className="flex-1 flex items-center justify-center p-8">
          <div className="max-w-md space-y-5">
            <h1 className="text-3xl font-medium tracking-tight leading-snug">
              One document per project. Your agent handles the rest.
            </h1>
            <p className="text-base text-neutral-500 dark:text-neutral-400 leading-relaxed">
              Write your project&apos;s Goals and Constraints, then connect your
              own coding agent (Claude Code, Codex, and more) to keep them true.
            </p>
            <button
              onClick={() => setShowNewModal(true)}
              className="inline-flex items-center gap-1.5 px-5 py-2.5 text-sm font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 transition-opacity cursor-pointer"
            >
              New project
              <ArrowUpRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0">
          {/* Desktop top navigation (mobile uses native bottom tab bar) */}
          <nav className="hidden sm:block shrink-0 border-b border-neutral-100 dark:border-neutral-800/80 select-none">
            <div className="max-w-3xl mx-auto px-6 py-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-0.5 sm:gap-1 flex-nowrap overflow-x-auto no-scrollbar min-w-0">
                {(
                  [
                    {
                      id: "doc" as const,
                      key: "doc",
                      label: "Dashboard",
                      badge: null as string | null,
                      hasNotificationDot: false,
                      title: undefined,
                      active: activeTab === "doc",
                      onClick: () => navigateTab("doc"),
                    },
                    {
                      id: "feed" as const,
                      key: "feed",
                      label: "Feed",
                      badge:
                        unseenProjectFeedCount > 0
                          ? String(unseenProjectFeedCount)
                          : null,
                      hasNotificationDot: unseenProjectFeedCount > 0,
                      title:
                        unseenProjectFeedCount > 0
                          ? `${unseenProjectFeedCount} new in project feed`
                          : "Project highlights feed",
                      active: activeTab === "feed",
                      onClick: () => navigateTab("feed"),
                    },
                    {
                      id: "chat" as const,
                      key: "chat",
                      label: "Chat",
                      badge: null as string | null,
                      hasNotificationDot:
                        activeTab !== "chat" &&
                        (activeDetail.chatUnreadCount ?? 0) > 0,
                      title:
                        (activeDetail.chatUnreadCount ?? 0) > 0
                          ? `Private chat (${activeDetail.chatUnreadCount} unread)`
                          : "Private chat (only visible to you)",
                      active: activeTab === "chat",
                      onClick: () => navigateTab("chat"),
                    },
                    {
                      id: "issues" as const,
                      key: "issues",
                      label: "Issues",
                      badge: null as string | null,
                      hasNotificationDot: unreadOpenIssuesCount > 0,
                      title:
                        unreadOpenIssuesCount > 0
                          ? `${unreadOpenIssuesCount} unread · ${myOpenIssuesCount} assigned to you (${openIssues.length} open)`
                          : myOpenIssuesCount > 0
                            ? `${myOpenIssuesCount} assigned to you (${openIssues.length} open)`
                            : `${openIssues.length} open (none assigned to you)`,
                      active: activeTab === "issues",
                      onClick: () => navigateTab("issues"),
                    },
                    {
                      id: "knowledge" as const,
                      key: "knowledge",
                      label: "Knowledge",
                      badge: null as string | null,
                      hasNotificationDot: false,
                      title: "Project overview, goals, constraints, and strategy",
                      active: activeTab === "knowledge",
                      onClick: () => navigateTab("knowledge"),
                    },
                    {
                      id: "events" as const,
                      key: "events",
                      label: "Log",
                      badge: null as string | null,
                      hasNotificationDot: !hasRunningAgents && hasNewLogEvents,
                      title:
                        !hasRunningAgents && hasNewLogEvents && latestLogEvent
                          ? `New: ${latestLogEvent.summary} (${formatRelativeAge(latestLogEvent.timestamp, clockNow)})`
                          : undefined,
                      active: activeTab === "events",
                      onClick: () => navigateTab("events"),
                    },
                  ]
                ).map((t) => {
                  const active = t.active;
                  return (
                    <button
                      key={t.key}
                      data-tour={`tab-${t.key}`}
                      title={t.title}
                      onClick={t.onClick}
                      className={`px-2.5 py-1 sm:py-1.5 rounded-full text-xs sm:text-[13px] font-medium transition-colors cursor-pointer inline-flex items-center gap-1 shrink-0 ${
                        active
                          ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                          : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                      }`}
                    >
                      {t.hasNotificationDot && (
                        <span
                          aria-hidden="true"
                          className="w-2 h-2 rounded-full bg-blue-500 shrink-0"
                        />
                      )}
                      {t.label}
                      {t.badge && (
                        <span className="font-mono text-xs opacity-70">
                          {t.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              {project.status === "active" ? (
                <div className="hidden sm:flex items-center gap-2 shrink-0">
                  <LiveActivityBadge
                    runs={liveActiveRuns}
                    locks={liveActiveLocks}
                    events={activeDetail.events}
                    agents={
                      hasActiveConnectedWatcher
                        ? (activeDetail.agents ?? [])
                        : (activeDetail.agents ?? []).filter(
                            (a) => a.lastErrorKind === "quota",
                          )
                    }
                    isProjectAdmin={isProjectAdmin}
                    onControlAgent={(name, input) =>
                      handleControlAgent(project.id, name, input)
                    }
                    onOpenIssueNumber={(num) => {
                      setActiveTab("issues");
                      setSelectedIssueNumber(num);
                      syncUrl(project.slug, "issues", num, "push");
                      refreshActiveProject(project.id);
                    }}
                    onOpenEvent={(eventId) => {
                      setLogSubView("events");
                      setActiveTab("events");
                      setSelectedIssueNumber(null);
                      setSelectedEventId(eventId);
                      syncUrl(project.slug, "events", null, "push", {
                        eventId,
                      });
                    }}
                    activeLogView={activeTab === "events" ? logSubView : null}
                    onOpenLog={() => {
                      setLogSubView("events");
                      navigateTab("events");
                    }}
                    onOpenSwarm={() => {
                      setLogSubView("swarm");
                      navigateTab("events");
                    }}
                  />
                  <div className="hidden md:flex items-center">
                    <NextWakeupBadge
                      upcomingWakeups={upcomingWakeups}
                      isClaireActive={hasRunningAgents}
                      now={clockNow}
                      compact
                      onOpenIssueNumber={(num) => {
                        setActiveTab("issues");
                        setSelectedIssueNumber(num);
                        syncUrl(project.slug, "issues", num, "push");
                        refreshActiveProject(project.id);
                      }}
                      onWakeClaire={() => setShowCommandPalette(true)}
                    />
                  </div>
                  <button
                    type="button"
                    data-tour="ask-claire"
                    onClick={() => setShowCommandPalette(true)}
                    title={`Switch tabs, projects, or ask agent (${shortcutLabel})`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white border border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors cursor-pointer shrink-0"
                  >
                    <MessageSquare className="w-3.5 h-3.5" />
                    <span>Ask agent</span>
                    <kbd className="font-mono text-[10px] text-neutral-400 dark:text-neutral-500">
                      {shortcutLabel}
                    </kbd>
                  </button>
                </div>
              ) : projects.length > 1 ? (
                <div className="hidden sm:flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowCommandPalette(true)}
                    title={`Switch tabs or projects (${shortcutLabel})`}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white border border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors cursor-pointer shrink-0"
                  >
                    <span>Switch project</span>
                    <kbd className="font-mono text-[10px] text-neutral-400 dark:text-neutral-500">
                      {shortcutLabel}
                    </kbd>
                  </button>
                </div>
              ) : null}
            </div>
          </nav>

          {/* Single active view */}
          <main className="flex-1 min-h-0">
            {activeTab === "doc" && (
              <DocumentPane
                projectId={project.id}
                projectSlug={project.slug}
                projectStatus={project.status}
                viewerEmail={userEmail}
                versions={activeDetail.versions}
                issues={activeDetail.issues}
                runs={liveActiveRuns}
                locks={liveActiveLocks}
                agents={liveActiveAgents}
                upcomingWakeups={upcomingWakeups}
                isClaireActive={hasRunningAgents}
                now={clockNow}
                isKilled={project.status === "killed"}
                isMac={isMac}
                onStartChat={handleStartStarterChat}
                onOpenIssueNumber={(num) => {
                  setActiveTab("issues");
                  setSelectedIssueNumber(num);
                  syncUrl(project.slug, "issues", num, "push");
                  refreshActiveProject(project.id);
                }}
                onWakeClaire={() => setShowCommandPalette(true)}
                activePageId={null}
                onSelectPageId={(pageId, push = true) => {
                  const nextPage = pageId || null;
                  if (nextPage) {
                    setSelectedDocPage(nextPage);
                    setActiveTab("knowledge");
                    syncUrl(
                      project.slug,
                      "knowledge",
                      null,
                      push ? "push" : "replace",
                      {
                        docPage: nextPage,
                      },
                    );
                  } else {
                    setSelectedDocPage(null);
                    syncUrl(
                      project.slug,
                      "doc",
                      null,
                      push ? "push" : "replace",
                    );
                  }
                }}
              />
            )}

            {activeTab === "feed" && (
              <DocumentSideHighlights
                projectId={project.id}
                variant="full"
                runs={liveActiveRuns}
                isClaireActive={hasRunningAgents}
                items={projectFeedItems}
                projectStatus={project.status}
                nextWakeup={upcomingWakeups[0] ?? null}
                onOpenItem={handleOpenHighlightItem}
                onDiscussInChat={handleOpenHighlightChat}
                onMarkSeen={handleMarkHighlightsSeen}
                onFlushSeenKeepalive={handleFlushHighlightsSeenKeepalive}
                onOpenIssueNumber={(num) => {
                  setActiveTab("issues");
                  setSelectedIssueNumber(num);
                  syncUrl(project.slug, "issues", num, "push");
                  refreshActiveProject(project.id);
                }}
              />
            )}

            {activeTab === "knowledge" && (
              <KnowledgePane
                projectId={project.id}
                projectSlug={project.slug}
                viewerEmail={userEmail}
                versions={activeDetail.versions}
                issues={activeDetail.issues}
                activePageId={selectedDocPage}
                onSelectPageId={(pageId, push = true) => {
                  const nextPage = pageId || null;
                  setSelectedDocPage(nextPage);
                  syncUrl(
                    project.slug,
                    "knowledge",
                    null,
                    push ? "push" : "replace",
                    {
                      docPage: nextPage,
                    },
                  );
                }}
                onOpenDashboard={() => navigateTab("doc")}
                onOpenIssueNumber={(num) => {
                  setActiveTab("issues");
                  setSelectedIssueNumber(num);
                  syncUrl(project.slug, "issues", num, "push");
                  refreshActiveProject(project.id);
                }}
                sharedFiles={activeDetail.sharedFiles}
                onOpenSharedFile={(sfId) =>
                  openCrossProjectView("shared", { sharedFileId: sfId })
                }
              />
            )}

            {activeTab === "chat" && (
              <ChatTab
                projectId={project.id}
                projectSlug={project.slug}
                projectName={project.name}
                projectStatus={project.status}
                messages={activeDetail.chatMessages ?? []}
                issues={activeDetail.issues}
                runs={liveActiveRuns}
                agentMembers={activeDetail.agentMembers ?? []}
                selectedAgentHandle={selectedChatAgent}
                onSelectAgentHandle={handleSelectChatAgent}
                isMac={isMac}
                quotedHighlight={quotedChatHighlight}
                onClearQuotedHighlight={() => setQuotedChatHighlight(null)}
                onSendMessage={(body) => handleSendChatMessage(body)}
                onMarkRead={handleMarkChatRead}
                onOpenIssueNumber={(num) => {
                  setActiveTab("issues");
                  setSelectedIssueNumber(num);
                  syncUrl(project.slug, "issues", num, "push");
                  refreshActiveProject(project.id);
                }}
              />
            )}

            {activeTab === "issues" && (
              <IssuesTab
                projectId={project.id}
                projectSlug={project.slug}
                projectName={project.name}
                latestDoc={latestDoc}
                versions={activeDetail.versions}
                issues={activeDetail.issues}
                secrets={activeDetail.secrets}
                runs={liveActiveRuns}
                locks={liveActiveLocks}
                agents={liveActiveAgents}
                agentMembers={activeDetail.agentMembers ?? []}
                viewerEmail={userEmail}
                selectedIssueNumber={selectedIssueNumber}
                navigationNonce={issuesTabNavNonce}
                scrollToBottomTarget={scrollIssueToBottomTarget}
                mobileChromeHidden={false}
                onMobileChromeHiddenChange={setMobileChromeHidden}
                onSelectIssueNumber={(num) => {
                  setScrollIssueToBottomTarget(null);
                  setSelectedIssueNumber(num);
                  syncUrl(project.slug, "issues", num, "push");
                  refreshActiveProject(project.id);
                }}
                onOpenProject={() => {
                  setScrollIssueToBottomTarget(null);
                  navigateTab("doc");
                }}
                onCopyLink={(num) => flash(`Copied link to #${num}`)}
                onCopyCommentLink={(num) =>
                  flash(`Copied comment link on #${num}`)
                }
                onReply={async (issueId, body, reassign, wakeClaire) => {
                  const projectId = project.id;
                  const trimmed = body.trim();
                  const now = Date.now();
                  const optimisticId = `${OPTIMISTIC_COMMENT_ID_PREFIX}${++optimisticReplySeqRef.current}_${now}`;
                  const targetIssue =
                    activeDetail.issues.find((i) => i.id === issueId) ??
                    detailCacheRef.current
                      .get(projectId)
                      ?.detail.issues.find((i) => i.id === issueId) ??
                    null;
                  const prevAssignedItem =
                    assignedIssuesRef.current.find(
                      (item) => item.id === issueId,
                    ) ?? null;
                  const wasUnread = Boolean(
                    prevAssignedItem?.isUnread || targetIssue?.isUnread,
                  );

                  const pendingReply: PendingIssueReply = {
                    projectId,
                    issueId,
                    comment: {
                      id: optimisticId,
                      issueId,
                      projectId,
                      author: userEmail ?? "owner",
                      body: trimmed,
                      receipt: null,
                      proposedDocEdit: null,
                      actions: null,
                      createdAt: now,
                    },
                    reassignToClaire: reassign,
                    baseCommentCount: targetIssue
                      ? (targetIssue.comments ?? []).filter(
                          (c) => !isOptimisticCommentId(c.id),
                        ).length
                      : 0,
                    rollback: targetIssue
                      ? {
                          assigneeType: targetIssue.assigneeType,
                          assigneeLabel: targetIssue.assigneeLabel,
                          nextWakeAt: targetIssue.nextWakeAt,
                          updatedAt: targetIssue.updatedAt,
                          isUnread: targetIssue.isUnread,
                          lastReadAt: targetIssue.lastReadAt,
                          isNotified: targetIssue.isNotified,
                          notifiedAt: targetIssue.notifiedAt,
                          notifiedCommentId: targetIssue.notifiedCommentId,
                          snoozedUntil: targetIssue.snoozedUntil,
                        }
                      : null,
                  };

                  const optimisticTarget = targetIssue
                    ? applyOptimisticReplyToIssue(targetIssue, pendingReply)
                    : null;
                  pendingReply.leavesUserQueue = optimisticTarget
                    ? !isInUserQueue(optimisticTarget, userEmail)
                    : reassign;

                  pendingRepliesRef.current.set(optimisticId, pendingReply);
                  bumpIssueMutationVersion(projectId);
                  setDetail((prev) =>
                    prev
                      ? applyOptimisticReplyToDetail(prev, pendingReply)
                      : prev,
                  );
                  updateCachedProjectDetail(
                    detailCacheRef.current,
                    projectId,
                    (cached) =>
                      applyOptimisticReplyToDetail(cached, pendingReply),
                  );
                  if (optimisticTarget) {
                    setAssignedIssues((prev) =>
                      syncAssignedIssuesWithIssue(
                        prev,
                        project,
                        optimisticTarget,
                        userEmail,
                      ),
                    );
                  } else if (pendingReply.leavesUserQueue) {
                    setAssignedIssues((prev) =>
                      prev.filter((item) => item.id !== issueId),
                    );
                  }
                  if (wasUnread) {
                    adjustProjectUnreadCount(projectId, -1);
                  }

                  try {
                    const res = await api.commentIssue(projectId, issueId, {
                      body: trimmed,
                      reassignToClaire: reassign,
                      ...(wakeClaire !== undefined ? { wakeClaire } : {}),
                    });
                    pendingRepliesRef.current.delete(optimisticId);
                    bumpIssueMutationVersion(projectId);
                    const remainingPending = Array.from(
                      pendingRepliesRef.current.values(),
                    );
                    const commentCreatedAt =
                      res.comment?.createdAt ?? Date.now();
                    const serverInput = {
                      projectId,
                      issueId,
                      serverIssue: res.issue,
                      commentCreatedAt,
                      remainingPending,
                    };
                    setDetail((prev) =>
                      prev ? applyServerReplyToDetail(prev, serverInput) : prev,
                    );
                    updateCachedProjectDetail(
                      detailCacheRef.current,
                      projectId,
                      (cached) => applyServerReplyToDetail(cached, serverInput),
                    );
                    const confirmedIssue: Issue = {
                      ...res.issue,
                      isUnread: false,
                      isNotified: false,
                      notifiedAt: null,
                      notifiedCommentId: null,
                      snoozedUntil: null,
                      lastReadAt: Math.max(
                        targetIssue?.lastReadAt ?? 0,
                        commentCreatedAt,
                        res.issue.updatedAt,
                      ),
                    };
                    setAssignedIssues((prev) =>
                      reconcileAssignedIssuesWithPendingReplies(
                        syncAssignedIssuesWithIssue(
                          prev,
                          project,
                          confirmedIssue,
                          userEmail,
                        ),
                        remainingPending,
                      ),
                    );
                    void loadDetail(projectId, false).catch(() => {});
                    void loadProjects().catch(() => {});
                  } catch (err) {
                    pendingRepliesRef.current.delete(optimisticId);
                    bumpIssueMutationVersion(projectId);
                    const remainingPending = Array.from(
                      pendingRepliesRef.current.values(),
                    );
                    setDetail((prev) =>
                      prev
                        ? rollbackOptimisticReplyInDetail(prev, pendingReply)
                        : prev,
                    );
                    updateCachedProjectDetail(
                      detailCacheRef.current,
                      projectId,
                      (cached) =>
                        rollbackOptimisticReplyInDetail(cached, pendingReply),
                    );
                    if (prevAssignedItem) {
                      setAssignedIssues((prev) => {
                        const restored = prev.some(
                          (item) => item.id === prevAssignedItem.id,
                        )
                          ? prev
                          : [prevAssignedItem, ...prev];
                        return reconcileAssignedIssuesWithPendingReplies(
                          restored,
                          remainingPending,
                        );
                      });
                    }
                    if (wasUnread) {
                      adjustProjectUnreadCount(projectId, 1);
                    }
                    flash(
                      err instanceof Error ? err.message : "Failed to send reply",
                    );
                    void loadDetail(projectId, false).catch(() => {});
                    void loadProjects().catch(() => {});
                    throw err;
                  }
                }}
                onCloseIssue={async (issueId, summary) => {
                  const projectId = project.id;
                  const prevDetailIssue =
                    activeDetail.issues.find((i) => i.id === issueId) ?? null;
                  try {
                    const res = await api.closeIssue(projectId, issueId, summary);
                    bumpIssueMutationVersion(projectId);
                    applyConfirmedIssueUpdate(project, res.issue, {
                      prevIssue: prevDetailIssue,
                    });
                    flash(`Closed #${res.issue.number}`);
                    void loadDetail(projectId, false).catch(() => {});
                    void loadProjects().catch(() => {});
                  } catch (err) {
                    flash(
                      err instanceof Error
                        ? err.message
                        : "Failed to close issue",
                    );
                    throw err;
                  }
                }}
                onReopenIssue={async (issueId) => {
                  const projectId = project.id;
                  const prevDetailIssue =
                    activeDetail.issues.find((i) => i.id === issueId) ?? null;
                  try {
                    const res = await api.reopenIssue(projectId, issueId);
                    bumpIssueMutationVersion(projectId);
                    applyConfirmedIssueUpdate(project, res.issue, {
                      prevIssue: prevDetailIssue,
                    });
                    flash(`Reopened #${res.issue.number}`);
                    void loadDetail(projectId, false).catch(() => {});
                    void loadProjects().catch(() => {});
                  } catch (err) {
                    flash(
                      err instanceof Error
                        ? err.message
                        : "Failed to reopen issue",
                    );
                    throw err;
                  }
                }}
                onMarkRead={handleMarkIssueRead}
                onMarkUnread={handleMarkIssueUnread}
                onAcknowledge={(issueId) =>
                  handleAcknowledgeIssue(project.id, issueId)
                }
                onSnooze={(issueId, snoozedUntil) =>
                  handleSnoozeIssue(project.id, issueId, snoozedUntil)
                }
                onUnsnooze={(issueId) =>
                  handleUnsnoozeIssue(project.id, issueId)
                }
                onMarkAllRead={handleMarkAllIssuesRead}
                onVaultRequestCompleted={async ({ message, updatedIssue }) => {
                  const projectId = project.id;
                  bumpIssueMutationVersion(projectId);
                  if (updatedIssue) {
                    const prevDetailIssue =
                      activeDetail.issues.find(
                        (i) => i.id === updatedIssue.id,
                      ) ?? null;
                    applyConfirmedIssueUpdate(project, updatedIssue, {
                      prevIssue: prevDetailIssue,
                    });
                  }
                  void loadProjects().catch(() => {});
                  await loadDetail(projectId, false);
                  flash(message);
                }}
                onTriggerKill={isProjectAdmin ? openDeleteModal : undefined}
              />
            )}

            {activeTab === "vault" && (
              <VaultTab
                projectId={project.id}
                projectSlug={project.slug}
                secrets={activeDetail.secrets}
                agentMembers={activeDetail.agentMembers ?? []}
                isKilled={project.status === "killed"}
                onAdd={async (input) => {
                  await api.upsertSecret(project.id, input);
                  await loadDetail(project.id, false);
                  flash(`Saved ${input.name}`);
                }}
                onUpdateHosts={async (secretId, hosts, allowedAgents) => {
                  const res = await api.updateSecretHosts(
                    project.id,
                    secretId,
                    hosts,
                    allowedAgents,
                  );
                  await loadDetail(project.id, false);
                  flash(res.changed ? "Updated secret settings" : "No changes");
                }}
                onDelete={async (secretId) => {
                  await api.deleteSecret(project.id, secretId);
                  await loadDetail(project.id, false);
                  flash("Removed secret");
                }}
                onStartOAuth={async (input) => {
                  const res = await api.startOAuth(project.id, input);
                  window.location.assign(res.authorizeUrl);
                }}
                onRefreshOAuth={async (secretId) => {
                  const res = await api.refreshOAuthSecret(project.id, secretId);
                  await loadDetail(project.id, false);
                  flash(`Refreshed ${res.secret.name}`);
                }}
              />
            )}

            {activeTab === "events" && (
              <EventLogTab
                projectId={project.id}
                projectSlug={project.slug}
                events={activeDetail.events}
                runs={liveActiveRuns}
                agents={activeDetail.agents ?? []}
                boardMessages={activeDetail.boardMessages ?? []}
                latestBoardSeq={activeDetail.latestBoardSeq ?? 0}
                isProjectAdmin={isProjectAdmin}
                highlights={activeDetail.highlights}
                movieHighlights={activeDetail.movieHighlights}
                focusEventId={selectedEventId}
                subView={logSubView}
                onSubViewChange={setLogSubView}
                onControlAgent={(name, input) =>
                  handleControlAgent(project.id, name, input)
                }
                onPostBoardMessage={(input) =>
                  handlePostBoardMessage(project.id, input)
                }
                onOpenIssueNumber={(num) => {
                  setActiveTab("issues");
                  setSelectedIssueNumber(num);
                  syncUrl(project.slug, "issues", num, "push");
                  refreshActiveProject(project.id);
                }}
                onCopyEventLink={() => flash("Copied link to log event")}
              />
            )}
          </main>

          {/* Native mobile bottom tab bar (hidden when inside an issue thread so the reply dock owns the bottom) */}
          {!isMobileIssueDetail && (
            <nav
              aria-label="Project sections"
              className="sm:hidden shrink-0 border-t border-neutral-100 dark:border-neutral-800/80 bg-white/95 dark:bg-[#0a0a0a]/95 backdrop-blur-md pb-[env(safe-area-inset-bottom)] select-none"
            >
              <div className="grid grid-cols-6">
                {(
                  [
                    {
                      id: "doc" as const,
                      key: "doc",
                      label: "Dashboard",
                      Icon: LayoutDashboard,
                      badge: null as string | null,
                      hasNotificationDot: false,
                      hasActiveDot: false,
                      active: activeTab === "doc",
                      onClick: () => navigateTab("doc"),
                    },
                    {
                      id: "feed" as const,
                      key: "feed",
                      label: "Feed",
                      Icon: Sparkles,
                      badge:
                        unseenProjectFeedCount > 0
                          ? String(unseenProjectFeedCount)
                          : null,
                      hasNotificationDot: unseenProjectFeedCount > 0,
                      hasActiveDot: false,
                      active: activeTab === "feed",
                      onClick: () => navigateTab("feed"),
                    },
                    {
                      id: "chat" as const,
                      key: "chat",
                      label: "Chat",
                      Icon: MessageSquare,
                      badge: null as string | null,
                      hasNotificationDot:
                        activeTab !== "chat" &&
                        (activeDetail.chatUnreadCount ?? 0) > 0,
                      hasActiveDot: false,
                      active: activeTab === "chat",
                      onClick: () => navigateTab("chat"),
                    },
                    {
                      id: "issues" as const,
                      key: "issues",
                      label: "Issues",
                      Icon: CircleDot,
                      badge: null as string | null,
                      hasNotificationDot: unreadOpenIssuesCount > 0,
                      hasActiveDot: false,
                      active: activeTab === "issues",
                      onClick: () => navigateTab("issues"),
                    },
                    {
                      id: "knowledge" as const,
                      key: "knowledge",
                      label: "Knowledge",
                      Icon: BookOpen,
                      badge: null as string | null,
                      hasNotificationDot: false,
                      hasActiveDot: false,
                      active: activeTab === "knowledge",
                      onClick: () => navigateTab("knowledge"),
                    },
                    {
                      id: "events" as const,
                      key: "events",
                      label: "Log",
                      Icon: Activity,
                      badge: null as string | null,
                      hasNotificationDot: !hasRunningAgents && hasNewLogEvents,
                      hasActiveDot: hasRunningAgents,
                      active: activeTab === "events",
                      onClick: () => navigateTab("events"),
                    },
                  ]
                ).map((t) => {
                  const active = t.active;
                  const Icon = t.Icon;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      data-tour={`tab-${t.key}`}
                      aria-current={active ? "page" : undefined}
                      onClick={t.onClick}
                      className={`min-h-[54px] pt-1.5 pb-1 flex flex-col items-center justify-center gap-0.5 active:scale-95 transition-[colors,transform] cursor-pointer ${
                        active
                          ? "text-neutral-950 dark:text-white"
                          : "text-neutral-400 dark:text-neutral-500"
                      }`}
                    >
                      <span className="relative inline-flex items-center justify-center">
                        <Icon
                          className="w-5 h-5"
                          strokeWidth={active ? 2.2 : 1.75}
                        />
                        {t.hasNotificationDot && (
                          <span
                            aria-hidden="true"
                            className="absolute -top-0.5 -left-1.5 w-2 h-2 rounded-full bg-blue-500 ring-2 ring-white dark:ring-[#0a0a0a]"
                          />
                        )}
                        {t.hasActiveDot && (
                          <span
                            aria-hidden="true"
                            className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-emerald-500 animate-pulse ring-2 ring-white dark:ring-[#0a0a0a]"
                          />
                        )}
                        {t.badge && (
                          <span className="absolute -top-1.5 -right-3.5 min-w-[16px] h-[16px] px-1 rounded-full font-mono text-[10px] leading-none inline-flex items-center justify-center tabular-nums bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                            {t.badge}
                          </span>
                        )}
                      </span>
                      <span
                        className={`text-[10px] leading-tight truncate max-w-full px-0.5 ${
                          active ? "font-semibold" : "font-medium"
                        }`}
                      >
                        {t.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </nav>
          )}
        </div>
      )}

      {showNewModal && (
        <NewProjectModal
          onClose={() => setShowNewModal(false)}
          onLimitReached={() => {
            setShowNewModal(false);
            openBillingModal(
              "Free includes 1 active project. Upgrade to Pro for unlimited active projects and collaborators.",
            );
          }}
          onCreated={async (id) => {
            setShowNewModal(false);
            setIsCrossProjectView(false);
            setActiveTab("doc");
            setSelectedIssueNumber(null);
            setSelectedDocPage(null);
            setSelectedEventId(null);
            selectedIdRef.current = id;
            setSelectedId(id);
            setDetailError(null);
            await loadProjects();
            await loadDetail(id, true);
          }}
        />
      )}

      {showRenameModal && project && (
        <RenameProjectModal
          currentName={project.name}
          onClose={() => setShowRenameModal(false)}
          onRename={handleRenameProject}
        />
      )}

      {showCollaboratorsModal && (
        <CollaboratorsModal
          projectId={project?.id ?? null}
          projectSlug={project?.slug ?? null}
          projectName={project?.name ?? null}
          projectCount={projects.length}
          members={project ? (detail?.members ?? []) : []}
          agentMembers={project ? (detail?.agentMembers ?? []) : []}
          projectTokens={project ? (detail?.projectTokens ?? []) : []}
          entityActivity={project ? (detail?.entityActivity ?? {}) : {}}
          webhooks={project ? (detail?.webhooks ?? []) : []}
          schedules={project ? (detail?.schedules ?? []) : []}
          locks={project ? (detail?.locks ?? []) : []}
          viewerEmail={userEmail}
          viewerRole={detail?.viewerRole ?? "admin"}
          onClose={() => setShowCollaboratorsModal(false)}
          onCreateProject={() => {
            setShowCollaboratorsModal(false);
            setShowNewModal(true);
          }}
          onUpgradeRequired={() => {
            setShowCollaboratorsModal(false);
            openBillingModal("Collaborators require the Pro plan ($5/month).");
          }}
          onInvite={
            project
              ? async (email, role) => {
                  const res = await api.inviteMember(project.id, {
                    email,
                    role,
                  });
                  await loadDetail(project.id, false);
                  flash(
                    res.emailSent
                      ? `Invited ${formatUserHandle(email)} — email sent`
                      : `Added ${formatUserHandle(email)} (email not sent${res.emailError ? `: ${res.emailError}` : ""})`,
                  );
                  return res;
                }
              : undefined
          }
          onUpdateRole={
            project
              ? async (email, role) => {
                  await api.updateMemberRole(project.id, email, role);
                  await Promise.all([
                    loadDetail(project.id, false),
                    loadProjects().catch(() => {}),
                  ]);
                  flash(`Updated ${formatUserHandle(email)} to ${role}`);
                }
              : undefined
          }
          onRemove={
            project
              ? async (email) => {
                  await api.removeMember(project.id, email);
                  await Promise.all([
                    loadDetail(project.id, false),
                    loadProjects().catch(() => {}),
                  ]);
                  flash(`Removed ${formatUserHandle(email)}`);
                }
              : undefined
          }
          onUpdateAgent={
            project
              ? async (currentHandle, input) => {
                  const res = await api.updateAgentMember(
                    project.id,
                    currentHandle,
                    input,
                  );
                  await loadDetail(project.id, false);
                  flash(`Updated @${res.agent.handle}`);
                }
              : undefined
          }
          onRemoveAgent={
            project
              ? async (handle) => {
                  await api.deleteAgentMember(project.id, handle);
                  await loadDetail(project.id, false);
                  flash(`Removed @${handle}`);
                }
              : undefined
          }
          onRevokeToken={async (tok) => {
            if (project && tok.projectId === project.id) {
              await api.revokeProjectToken(project.id, tok.id);
            } else {
              await api.revokeToken(tok.id);
            }
            if (project) await loadDetail(project.id, false);
            flash(`Revoked key ${tok.name}`);
          }}
          onChanged={() => {
            if (project) void loadDetail(project.id, false);
            void loadProjects().catch(() => {});
          }}
        />
      )}

      {showCommandPalette && (projects.length > 0 || project || isCrossProjectView) && (
        <CommandPaletteModal
          projects={projects}
          currentProject={
            isCrossProjectView
              ? null
              : (project ?? projects.find((p) => p.id === selectedId) ?? null)
          }
          isAssignedIssuesView={isCrossProjectView}
          activeTab={isCrossProjectView ? null : activeTab}
          crossProjectTab={isCrossProjectView ? crossProjectTab : null}
          tabIndicators={
            isCrossProjectView
              ? (() => {
                  const unseenHighlights = mergedUnifiedFeedItems.filter(
                    (item) => !item.isSeen,
                  ).length;
                  return {
                    highlights: {
                      badge:
                        unseenHighlights > 0
                          ? `${unseenHighlights} new`
                          : null,
                      hasNotificationDot: unseenHighlights > 0,
                    },
                    issues: {
                      badge:
                        mergedAssignedIssues.length > 0
                          ? `${mergedAssignedIssues.length} open`
                          : null,
                      hasNotificationDot: totalUnreadAssignedCount > 0,
                    },
                    projects: {
                      badge:
                        projects.length > 0 ? String(projects.length) : null,
                    },
                    shared: {
                      badge:
                        sharedFiles.length > 0
                          ? String(sharedFiles.length)
                          : null,
                    },
                  };
                })()
              : {
                  feed: {
                    badge:
                      unseenProjectFeedCount > 0
                        ? `${unseenProjectFeedCount} new`
                        : null,
                    hasNotificationDot: unseenProjectFeedCount > 0,
                  },
                  chat: {
                    badge:
                      activeTab !== "chat" &&
                      (activeDetail?.chatUnreadCount ?? 0) > 0
                        ? `${activeDetail?.chatUnreadCount} unread`
                        : null,
                    hasNotificationDot:
                      activeTab !== "chat" &&
                      (activeDetail?.chatUnreadCount ?? 0) > 0,
                  },
                  issues: {
                    badge:
                      unreadOpenIssuesCount > 0
                        ? `${unreadOpenIssuesCount} unread`
                        : openIssues.length > 0
                          ? `${openIssues.length} open`
                          : null,
                    hasNotificationDot: unreadOpenIssuesCount > 0,
                  },
                  events: {
                    badge: hasRunningAgents ? "running" : null,
                    hasNotificationDot: !hasRunningAgents && hasNewLogEvents,
                    hasActiveDot: hasRunningAgents,
                  },
                }
          }
          recentProjectIds={recentProjectIds}
          nextAssignedIssue={nextAssignedIssue}
          assignedIssuesCount={mergedAssignedIssues.length}
          unreadAssignedCount={totalUnreadAssignedCount}
          activeRun={
            isCrossProjectView || !hasConnectedWatcher
              ? null
              : (detail?.runs.find((r) => isRunActive(r)) ?? null)
          }
          isMac={isMac}
          onClose={() => setShowCommandPalette(false)}
          onSelectProject={(projectId) => handleSelectProject(projectId)}
          onSelectTab={navigateTab}
          onSelectCrossProjectTab={handleCrossProjectTabChange}
          onJumpToIssue={handleJumpToIssue}
          onOpenAssignedIssues={openAssignedIssues}
          onSendToClaire={async (prompt) => {
            await handleStartStarterChat(prompt);
          }}
          onSendToChat={async (prompt) => {
            await handleSendChatMessage(prompt, { navigate: true });
          }}
          onBroadcastToAllProjects={async (prompt) => {
            const trimmedPrompt = prompt.trim();
            const targets = projects.filter((p) => p.status === "active");
            if (!trimmedPrompt || targets.length === 0) return;
            const results = await Promise.allSettled(
              targets.map(async (target) => {
                const res = await api.wakeClaire(target.id, trimmedPrompt);
                if (!res.woken) {
                  throw new Error(res.message || `Could not queue for ${target.name}`);
                }
                return target.id;
              }),
            );
            const succeeded = results.filter((r) => r.status === "fulfilled").length;
            const failed = results.length - succeeded;
            if (succeeded === 0) {
              throw new Error("Could not queue message for any active project.");
            }
            void loadProjects().catch(() => {});
            flash(
              failed > 0
                ? `Sent to ${succeeded}/${targets.length} active projects (${failed} failed)`
                : `Sent to all ${succeeded} active ${succeeded === 1 ? "project" : "projects"}`,
            );
          }}
        />
      )}

      {showBillingModal && (
        <BillingModal
          billing={billingStatus}
          loading={billingLoading}
          reason={billingModalReason}
          onClose={closeBillingModal}
          onRefresh={() => void loadBillingStatus()}
          onCheckout={async (plan) => {
            const { url } = await api.createCheckoutSession(plan);
            window.location.href = url;
          }}
          onOpenPortal={async () => {
            const { url } = await api.createBillingPortalSession();
            window.location.href = url;
          }}
        />
      )}

      {showMovieModal && project && detail && (
        <ProjectMovieModal
          project={project}
          versions={detail.versions}
          issues={detail.issues}
          highlights={detail.highlights}
          events={detail.events}
          movieHighlights={detail.movieHighlights}
          isEditingHighlights={
            hasConnectedWatcher &&
            detail.runs.some(
              (r) =>
                isRunActive(r) &&
                /movie highlight/i.test(r.currentStep),
            )
          }
          onGenerateHighlights={
            project.status === "active"
              ? async () => {
                  const res = await api.generateMovieHighlights(project.id);
                  if (!res.woken) {
                    throw new Error(
                      res.message || "Agent could not be woken.",
                    );
                  }
                  await loadDetail(project.id, false);
                }
              : undefined
          }
          onEnableShare={async (cutId, ogImage) => {
            const res = await api.enableMovieShare(project.id, cutId, ogImage);
            await loadDetail(project.id, false);
            return { shareToken: res.shareToken, shareUrl: res.shareUrl };
          }}
          onDisableShare={async (cutId) => {
            await api.disableMovieShare(project.id, cutId);
            await loadDetail(project.id, false);
          }}
          defaultTheme={theme}
          onClose={() => setShowMovieModal(false)}
          onDownloaded={(filename) => flash(`Saved ${filename}`)}
          onNotice={(msg) => flash(msg)}
        />
      )}

      {showTour && project && (
        <OnboardingTour
          shortcutLabel={shortcutLabel}
          onFinish={() => {
            markOnboardingTourCompleted();
            setShowTour(false);
          }}
        />
      )}

      {showDeleteModal && project && (
        <div className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-5">
          <form
            onSubmit={handleDeleteProject}
            className="bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 rounded-2xl w-full max-w-md overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between">
              <span className="text-base font-medium text-red-600 dark:text-red-400">
                Delete project
              </span>
              <button
                type="button"
                onClick={() => setShowDeleteModal(false)}
                className="p-1 text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-sm">
              <p className="text-neutral-700 dark:text-neutral-300 leading-relaxed">
                This will permanently delete{" "}
                <span className="font-mono font-medium text-neutral-950 dark:text-white">
                  {project.name}
                </span>
                , including its document history, issues, encrypted vault
                secrets, and event log.{" "}
                <strong className="font-medium text-red-600 dark:text-red-400">
                  This action is irreversible.
                </strong>
              </p>

              <div className="space-y-1.5">
                <label className="block text-xs font-mono text-neutral-500 dark:text-neutral-400">
                  Type{" "}
                  <span className="text-neutral-900 dark:text-neutral-100 select-all">
                    {project.name}
                  </span>{" "}
                  to confirm
                </label>
                <input
                  type="text"
                  value={deleteConfirmName}
                  onChange={(e) => setDeleteConfirmName(e.target.value)}
                  placeholder={project.name}
                  autoFocus
                  className="w-full px-3.5 py-2 text-sm font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-red-500 dark:focus:border-red-500"
                />
              </div>

              {deleteError && (
                <p className="text-xs text-red-600 dark:text-red-400">
                  {deleteError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowDeleteModal(false)}
                  className="px-4 py-1.5 text-xs font-medium rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={
                    deletingProject ||
                    deleteConfirmName.trim() !== project.name
                  }
                  className="px-4 py-1.5 text-xs font-medium rounded-full bg-red-600 text-white hover:bg-red-700 disabled:opacity-40 cursor-pointer"
                >
                  {deletingProject ? "Deleting…" : "Delete permanently"}
                </button>
              </div>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
