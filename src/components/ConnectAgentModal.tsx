import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowLeft,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Clock,
  Copy,
  Loader2,
  Lock,
  Plus,
  Skull,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  User,
  Webhook,
  X,
} from "lucide-react";
import { api } from "../api";
import { formatModelShort, formatTimestamp, formatUserHandle } from "../lib/format";
import type {
  AgentMember,
  AgentWatcher,
  ApiTokenInfo,
  ApiTokenScope,
  Project,
  ProjectAgent,
  ProjectLock,
  ProjectMember,
  ProjectMemberRole,
  ProjectSchedule,
  ProjectSummary,
  ProjectWebhook,
} from "../types";

type ModalView = "choose" | "agent-member" | "orchestrator" | "user-api" | "manage";

interface ConnectAgentModalProps {
  project?: Project | null;
  projects?: ProjectSummary[];
  projectCount?: number;
  members?: ProjectMember[];
  agentMembers?: AgentMember[];
  viewerEmail?: string | null;
  viewerRole?: ProjectMemberRole;
  locks?: ProjectLock[];
  connectedWatchers?: AgentWatcher[];
  checkingConnection?: boolean;
  webhooks?: ProjectWebhook[];
  schedules?: ProjectSchedule[];
  agents?: ProjectAgent[];
  initialView?: ModalView;
  onCreateProject?: () => void;
  onControlAgent?: (
    name: string,
    input: { action: "cancel" | "kill" | "switch_model"; model?: string },
  ) => Promise<void>;
  onUpdateCoordinator?: (email: string) => Promise<void>;
  onClose: () => void;
  onChanged: () => void;
}

const VIEW_TITLES: Record<Exclude<ModalView, "choose">, string> = {
  "agent-member": "Add a project agent",
  orchestrator: "Connect via CLI (dcl watch)",
  "user-api": "Connect via API as you",
  manage: "Manage connections",
};

interface CommandRowProps {
  label?: string;
  value: string;
  href?: string;
  copied: boolean;
  onCopy: () => void;
  copyTitle: string;
}

const CommandRow = ({
  label,
  value,
  href,
  copied,
  onCopy,
  copyTitle,
}: CommandRowProps) => (
  <div className="flex items-center justify-between gap-2">
    <div className="min-w-0 flex items-center gap-2">
      {label && (
        <span className="text-neutral-400 dark:text-neutral-500 shrink-0">
          {label}
        </span>
      )}
      {href ? (
        <a
          href={href}
          target="_blank"
          rel="noreferrer"
          className="truncate text-neutral-800 dark:text-neutral-200 underline underline-offset-2 hover:text-black dark:hover:text-white"
        >
          {value}
        </a>
      ) : (
        <code className="truncate text-neutral-800 dark:text-neutral-200">
          {value}
        </code>
      )}
    </div>
    <button
      type="button"
      onClick={onCopy}
      className="p-1 text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer shrink-0"
      title={copyTitle}
      aria-label={copyTitle}
    >
      {copied ? (
        <Check className="w-3.5 h-3.5 text-emerald-500" />
      ) : (
        <Copy className="w-3.5 h-3.5" />
      )}
    </button>
  </div>
);

export const ConnectAgentModal = ({
  project = null,
  projects = [],
  projectCount,
  members = [],
  agentMembers = [],
  viewerEmail = null,
  viewerRole = "admin",
  locks = [],
  connectedWatchers = [],
  checkingConnection = false,
  webhooks = [],
  schedules = [],
  agents = [],
  initialView = "choose",
  onCreateProject,
  onControlAgent,
  onUpdateCoordinator,
  onClose,
  onChanged,
}: ConnectAgentModalProps) => {
  const [view, setView] = useState<ModalView>(initialView);
  const [tokens, setTokens] = useState<ApiTokenInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [tokenName, setTokenName] = useState("");
  const [creating, setCreating] = useState(false);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [createdAgent, setCreatedAgent] = useState<{
    agent: AgentMember;
    token: string | null;
    mcpUrl: string;
  } | null>(null);
  const [agentHandleDraft, setAgentHandleDraft] = useState("");
  const [agentDisplayNameDraft, setAgentDisplayNameDraft] = useState("");
  const [agentBioDraft, setAgentBioDraft] = useState("");
  const [agentEventMode, setAgentEventMode] = useState<"direct" | "all">("direct");
  const [agentPushUrlDraft, setAgentPushUrlDraft] = useState("");
  const [deletingAgentHandle, setDeletingAgentHandle] = useState<string | null>(null);
  const [showGuideWithoutToken, setShowGuideWithoutToken] = useState(false);
  const [showDetails, setShowDetails] = useState(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [switchingAgent, setSwitchingAgent] = useState<string | null>(null);
  const [modelDraft, setModelDraft] = useState("");
  const [busyControlKey, setBusyControlKey] = useState<string | null>(null);
  const [savingCoordinator, setSavingCoordinator] = useState(false);
  const [installOs, setInstallOs] = useState<"unix" | "windows">(() => {
    if (typeof navigator !== "undefined") {
      const ua = `${navigator.platform ?? ""} ${navigator.userAgent ?? ""}`;
      if (/win/i.test(ua)) return "windows";
    }
    return "unix";
  });

  const origin = typeof window !== "undefined" ? window.location.origin : "";
  const displayHost =
    typeof window !== "undefined" && window.location.host
      ? window.location.host
      : "declare.uriv.me";
  const effectiveProjectCount =
    projectCount ?? (project ? Math.max(projects.length, 1) : projects.length);
  const hasZeroProjects = effectiveProjectCount === 0;

  const loadTokens = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listTokens(project?.id);
      setTokens(res.tokens);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load tokens");
    } finally {
      setLoading(false);
    }
  }, [project?.id]);

  useEffect(() => {
    void loadTokens();
  }, [loadTokens]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const navigateTo = (nextView: ModalView) => {
    setNewToken(null);
    setCreatedAgent(null);
    setShowGuideWithoutToken(false);
    setShowDetails(false);
    setError(null);
    setTokenName("");
    setView(nextView);
  };

  const handleCreateAgentMember = async () => {
    if (!project || creating) return;
    const handle = agentHandleDraft
      .trim()
      .toLowerCase()
      .replace(/^@+/, "");
    if (!handle) {
      setError("Enter a handle (e.g. muse, instinct, analyst).");
      return;
    }
    setCreating(true);
    setError(null);
    try {
      const res = await api.createAgentMember(project.id, {
        handle,
        displayName: agentDisplayNameDraft.trim() || null,
        bio: agentBioDraft.trim() || null,
        eventKinds: agentEventMode === "all" ? ["*"] : [],
        pushUrl: agentPushUrlDraft.trim() || null,
        createToken: true,
      });
      setCreatedAgent({
        agent: res.agent,
        token: res.token ?? null,
        mcpUrl: res.mcpUrl,
      });
      setAgentHandleDraft("");
      setAgentDisplayNameDraft("");
      setAgentBioDraft("");
      setAgentPushUrlDraft("");
      await loadTokens();
      onChanged();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not add project agent",
      );
    } finally {
      setCreating(false);
    }
  };

  const handleDeleteAgentMember = async (handle: string) => {
    if (!project || deletingAgentHandle) return;
    setDeletingAgentHandle(handle);
    setError(null);
    try {
      await api.deleteAgentMember(project.id, handle);
      await loadTokens();
      onChanged();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not remove project agent",
      );
    } finally {
      setDeletingAgentHandle(null);
    }
  };

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const createScopedToken = async (scope: ApiTokenScope, defaultName: string) => {
    if (creating) return;
    setCreating(true);
    setError(null);
    try {
      const res = await api.createToken({
        name: tokenName.trim() || defaultName,
        scope,
      });
      setNewToken(res.token);
      setShowGuideWithoutToken(false);
      setTokenName("");
      await loadTokens();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create token");
    } finally {
      setCreating(false);
    }
  };

  const handleRevoke = async (tokenId: string) => {
    try {
      await api.revokeToken(tokenId);
      setTokens((prev) => prev.filter((t) => t.id !== tokenId));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not revoke token");
    }
  };

  const handleReleaseLock = async (scope: string) => {
    if (!project) return;
    try {
      await api.releaseLock(project.id, scope);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not release lock");
    }
  };

  const handleDeleteWebhook = async (webhookId: string) => {
    if (!project) return;
    try {
      await api.deleteWebhook(project.id, webhookId);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete webhook");
    }
  };

  const handleDeleteSchedule = async (scheduleId: string) => {
    if (!project) return;
    try {
      await api.deleteSchedule(project.id, scheduleId);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete schedule");
    }
  };

  const handleControlAgent = async (
    name: string,
    input: { action: "cancel" | "kill" | "switch_model"; model?: string },
  ) => {
    if (!project || busyControlKey) return;
    setError(null);
    setBusyControlKey(`${name}:${input.action}`);
    try {
      if (onControlAgent) {
        await onControlAgent(name, input);
      } else {
        await api.controlProjectAgent(project.id, name, input);
        onChanged();
      }
      if (input.action === "switch_model") {
        setSwitchingAgent(null);
        setModelDraft("");
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not send agent control",
      );
    } finally {
      setBusyControlKey(null);
    }
  };

  const installCmd =
    installOs === "windows"
      ? `irm ${origin}/install.ps1 | iex`
      : `curl -fsSL ${origin}/install.sh | sh && export PATH="$HOME/.local/bin:$PATH"`;
  const loginCmd = `dcl login --url ${origin} --token ${newToken ?? "<YOUR_TOKEN>"}`;
  const watchCmd = "dcl watch";
  const allOrchestratorCmds = [installCmd, loginCmd, watchCmd].join("\n");
  const humanDocsUrl = `${origin}/llms-human.txt`;
  const humanCurlCmd = project
    ? `curl -s -H "Authorization: Bearer ${newToken ?? "<YOUR_TOKEN>"}" ${origin}/api/projects/${project.id}/state`
    : `curl -s -H "Authorization: Bearer ${newToken ?? "<YOUR_TOKEN>"}" ${origin}/api/projects`;

  const adminActiveProjects = projects.filter(
    (p) =>
      p.status === "active" &&
      p.viewerRole === "admin" &&
      p.canCoordinate !== false,
  );
  const connectedAdminCount = adminActiveProjects.filter(
    (p) => Boolean(p.activeWatcher),
  ).length;
  const isProjectAdmin = !project || viewerRole === "admin";
  const projectAdmins = members.filter((m) => m.role === "admin");
  const normalizedViewer = viewerEmail?.trim().toLowerCase() ?? "";
  const effectiveCoordinator = project
    ? (project.coordinatorEmail?.trim() || project.ownerEmail).toLowerCase()
    : null;
  const isDesignatedCoordinator =
    !project ||
    !normalizedViewer ||
    !effectiveCoordinator ||
    effectiveCoordinator === normalizedViewer;

  const handleCoordinatorChange = async (nextEmail: string) => {
    if (!project || !onUpdateCoordinator || savingCoordinator) return;
    if (nextEmail === effectiveCoordinator) return;
    setSavingCoordinator(true);
    setError(null);
    try {
      await onUpdateCoordinator(nextEmail);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not switch coordinator",
      );
    } finally {
      setSavingCoordinator(false);
    }
  };

  const liveAgents = agents.filter((a) => a.state !== "killed");

  const manageSummaryParts = [
    liveAgents.length > 0
      ? `${liveAgents.length} ${liveAgents.length === 1 ? "agent" : "agents"}`
      : null,
    tokens.length > 0
      ? `${tokens.length} ${tokens.length === 1 ? "token" : "tokens"}`
      : null,
    webhooks.length > 0
      ? `${webhooks.length} ${webhooks.length === 1 ? "webhook" : "webhooks"}`
      : null,
    schedules.length > 0
      ? `${schedules.length} ${schedules.length === 1 ? "schedule" : "schedules"}`
      : null,
    locks.length > 0
      ? `${locks.length} ${locks.length === 1 ? "lock" : "locks"}`
      : null,
  ].filter((part): part is string => part !== null);

  const hasManageItems = manageSummaryParts.length > 0;

  const renderTokenBanner = () =>
    newToken ? (
      <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 p-3 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-medium text-emerald-900 dark:text-emerald-200">
            Token created (shown once)
          </span>
          <button
            type="button"
            onClick={() => void copyText("token", newToken)}
            className="inline-flex items-center gap-1 text-xs font-mono text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer"
          >
            {copiedKey === "token" ? (
              <Check className="w-3.5 h-3.5" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            {copiedKey === "token" ? "Copied" : "Copy"}
          </button>
        </div>
        <code className="block text-[11px] font-mono break-all text-neutral-800 dark:text-neutral-200">
          {newToken}
        </code>
      </div>
    ) : null;

  const renderCreateStep = (opts: {
    scope: ApiTokenScope;
    defaultName: string;
    placeholder: string;
    prompt: string;
    existingHint: string;
  }) => (
    <div className="space-y-3">
      <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
        {opts.prompt}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void createScopedToken(opts.scope, opts.defaultName);
        }}
        className="flex items-center gap-2"
      >
        <input
          type="text"
          value={tokenName}
          onChange={(e) => setTokenName(e.target.value)}
          placeholder={opts.placeholder}
          autoFocus
          className="flex-1 min-w-0 px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] outline-none focus:border-neutral-500"
        />
        <button
          type="submit"
          disabled={creating}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-40 cursor-pointer shrink-0"
        >
          <Plus className="w-3.5 h-3.5" />
          {creating ? "Creating…" : "Create token"}
        </button>
      </form>
      <button
        type="button"
        onClick={() => setShowGuideWithoutToken(true)}
        className="text-xs text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white underline underline-offset-2 cursor-pointer"
      >
        {opts.existingHint}
      </button>
    </div>
  );

  return (
    <div
      className="fixed inset-0 z-50 bg-black/35 dark:bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Connect agent & API"
        className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-3">
          {view === "choose" ? (
            <div className="flex items-start gap-2.5 min-w-0">
              <Terminal className="w-4 h-4 text-neutral-500 mt-0.5 shrink-0" />
              <div className="min-w-0 space-y-0.5">
                <h2 className="text-base font-medium tracking-tight">
                  Connect agent &amp; API
                </h2>
                <div className="flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400">
                  {project ? (
                    connectedWatchers.length > 0 ? (
                      <>
                        <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-emerald-500" />
                        <span className="truncate text-emerald-700 dark:text-emerald-300">
                          Claire connected on {project.name} (
                          {connectedWatchers.map((w) => w.label).join(", ")})
                        </span>
                      </>
                    ) : checkingConnection ? (
                      <>
                        <Loader2
                          className="w-3 h-3 animate-spin text-neutral-400 shrink-0"
                          aria-hidden="true"
                        />
                        <span>Checking for connected agent…</span>
                      </>
                    ) : (
                      <>
                        <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-amber-500" />
                        <span>No orchestrator connected to {project.name}</span>
                      </>
                    )
                  ) : connectedAdminCount > 0 ? (
                    <>
                      <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-emerald-500" />
                      <span className="truncate text-emerald-700 dark:text-emerald-300">
                        Orchestrator active on {connectedAdminCount} of{" "}
                        {adminActiveProjects.length}{" "}
                        {adminActiveProjects.length === 1 ? "project" : "projects"}
                      </span>
                    </>
                  ) : hasZeroProjects ? (
                    <span>Create a project first to run an agent</span>
                  ) : (
                    <>
                      <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-amber-500" />
                      <span>Account-wide agent &amp; API connections</span>
                    </>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 min-w-0">
              <button
                type="button"
                onClick={() => navigateTo("choose")}
                aria-label="Back"
                className="p-1.5 -ml-1.5 rounded-full text-neutral-500 hover:text-black hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-800 transition-colors cursor-pointer shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
              <h2 className="text-base font-medium tracking-tight truncate">
                {VIEW_TITLES[view]}
              </h2>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-full text-neutral-400 hover:text-black dark:hover:text-white transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {error && (
            <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
          )}

          {hasZeroProjects && view !== "manage" && (
            <div
              data-zero-project-callout
              className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-neutral-900/50 p-3.5 space-y-2.5"
            >
              <div className="space-y-1">
                <p className="text-xs font-medium text-neutral-900 dark:text-neutral-100">
                  Create your first project first
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                  Create a project before connecting an agent so Claire has a
                  workspace and Goals/Constraints document to run.
                </p>
              </div>
              {onCreateProject && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onCreateProject();
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 active:scale-95 transition-[opacity,transform] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Create your first project
                </button>
              )}
            </div>
          )}

          {view === "choose" && (
            <>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                Choose whether you&apos;re connecting an orchestrator (&ldquo;Claire&rdquo;)
                to run projects, or using the API to represent you.
              </p>

              {project && projectAdmins.length > 1 && onUpdateCoordinator && (
                <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 px-3.5 py-2.5 space-y-1">
                  <div className="flex items-center justify-between gap-3">
                    <label
                      htmlFor="connect-coordinator-select"
                      className="text-xs font-medium text-neutral-700 dark:text-neutral-200 shrink-0"
                    >
                      Coordinator agent
                    </label>
                    {isProjectAdmin ? (
                      <select
                        id="connect-coordinator-select"
                        value={effectiveCoordinator ?? ""}
                        disabled={savingCoordinator}
                        onChange={(e) =>
                          void handleCoordinatorChange(e.target.value)
                        }
                        className="min-w-0 max-w-[220px] px-2.5 py-1 text-xs font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-full text-neutral-800 dark:text-neutral-200 focus:outline-none focus:border-black dark:focus:border-white disabled:opacity-40 cursor-pointer"
                      >
                        {projectAdmins.map((a) => {
                          const isSelf =
                            a.email.toLowerCase() === normalizedViewer;
                          return (
                            <option
                              key={a.email}
                              value={a.email.toLowerCase()}
                              className="bg-white dark:bg-[#111111]"
                            >
                              {formatUserHandle(a.email)}
                              {isSelf ? " (you)" : ""}
                            </option>
                          );
                        })}
                      </select>
                    ) : (
                      <span className="text-xs font-mono text-neutral-500 dark:text-neutral-400">
                        {formatUserHandle(effectiveCoordinator ?? "")}&apos;s
                        agent
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-neutral-400 dark:text-neutral-500">
                    Only the selected admin&apos;s machine can connect as Claire
                    for {project.name}.
                  </p>
                </div>
              )}

              <div className="space-y-2.5">
                {project && isProjectAdmin && (
                  <button
                    type="button"
                    onClick={() => navigateTo("agent-member")}
                    className="w-full text-left rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600 p-4 transition-colors cursor-pointer group"
                  >
                    <div className="flex items-start gap-3">
                      <div className="p-2 rounded-lg bg-neutral-100 dark:bg-neutral-900 text-neutral-800 dark:text-neutral-200 shrink-0">
                        <Sparkles className="w-4 h-4" />
                      </div>
                      <div className="flex-1 min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                            Add a project agent (MCP / API)
                          </span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800/80 text-neutral-500 dark:text-neutral-400">
                            this project
                          </span>
                          {agentMembers.length > 0 && (
                            <span className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400">
                              {agentMembers.length}{" "}
                              {agentMembers.length === 1 ? "agent" : "agents"}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                          Connect any AI agent (Antigravity, Muse, Instinct, Prompt2Bot,
                          Claude) strictly to {project.name} via remote{" "}
                          <code className="font-mono">/mcp</code> or HTTP API — with its
                          own handle, chat thread, and event subscriptions.
                        </p>
                      </div>
                      <ChevronRight className="w-4 h-4 text-neutral-400 group-hover:text-neutral-700 dark:group-hover:text-neutral-200 mt-1 shrink-0 transition-colors" />
                    </div>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => navigateTo("orchestrator")}
                  className="w-full text-left rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600 p-4 transition-colors cursor-pointer group"
                >
                  <div className="flex items-start gap-3">
                    <div className="p-2 rounded-lg bg-neutral-100 dark:bg-neutral-900 text-neutral-800 dark:text-neutral-200 shrink-0">
                      <Bot className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                          Connect an orchestrator (Claire)
                        </span>
                        <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800/80 text-neutral-500 dark:text-neutral-400">
                          account-wide
                        </span>
                        {connectedWatchers.length > 0 && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                            Connected
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                        Connect once on your machine via CLI (
                        <code className="font-mono">dcl watch</code>) using your own AI
                        coding subscription. Each run lets you choose your harness, model,
                        and whether to activate it on all your projects or specific ones.
                      </p>
                      {project && viewerRole === "member" && (
                        <p className="text-[11px] text-amber-700 dark:text-amber-300/90 leading-relaxed pt-0.5">
                          You&apos;re a collaborator on {project.name} — only project admins
                          can attach an orchestrator to it. Your orchestrator will only run
                          on projects you admin.
                        </p>
                      )}
                      {project &&
                        viewerRole === "admin" &&
                        !isDesignatedCoordinator &&
                        effectiveCoordinator && (
                          <p className="text-[11px] text-amber-700 dark:text-amber-300/90 leading-relaxed pt-0.5">
                            {project.name} is currently coordinated by{" "}
                            {formatUserHandle(effectiveCoordinator)}&apos;s
                            agent. Switch the coordinator above to connect your
                            own.
                          </p>
                        )}
                    </div>
                    <ChevronRight className="w-4 h-4 text-neutral-400 group-hover:text-neutral-700 dark:group-hover:text-neutral-200 mt-1 shrink-0 transition-colors" />
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => navigateTo("user-api")}
                  className="w-full text-left rounded-xl border border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600 p-4 transition-colors cursor-pointer group"
                >
                  <div className="flex items-start gap-3">
                    <div className="p-2 rounded-lg bg-neutral-100 dark:bg-neutral-900 text-neutral-800 dark:text-neutral-200 shrink-0">
                      <User className="w-4 h-4" />
                    </div>
                    <div className="flex-1 min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                          Connect via API as you
                        </span>
                        {viewerRole === "member" && (
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800/80 text-neutral-500 dark:text-neutral-400">
                            collaborator
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                        Act strictly under your own account via HTTP API — whether from a
                        personal AI agent, a script, or an integration. Edits and comments
                        appear as you and cannot impersonate Claire or access Vault/admin
                        endpoints.
                      </p>
                    </div>
                    <ChevronRight className="w-4 h-4 text-neutral-400 group-hover:text-neutral-700 dark:group-hover:text-neutral-200 mt-1 shrink-0 transition-colors" />
                  </div>
                </button>
              </div>

              {hasManageItems && (
                <button
                  type="button"
                  onClick={() => navigateTo("manage")}
                  className="w-full flex items-center justify-between gap-3 pt-3 border-t border-neutral-100 dark:border-neutral-800/80 text-xs text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white transition-colors cursor-pointer"
                >
                  <span className="font-medium text-neutral-700 dark:text-neutral-300">
                    Manage existing
                  </span>
                  <span className="inline-flex items-center gap-1.5 font-mono text-[11px] truncate">
                    <span className="truncate">{manageSummaryParts.join(" · ")}</span>
                    <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                  </span>
                </button>
              )}
            </>
          )}

          {view === "agent-member" && project && (
            <div className="space-y-4">
              {createdAgent ? (
                <div className="space-y-3">
                  <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-emerald-900 dark:text-emerald-200">
                        @{createdAgent.agent.handle} added to {project.name} (token shown once)
                      </span>
                      {createdAgent.token && (
                        <button
                          type="button"
                          onClick={() =>
                            void copyText("agent-token", createdAgent.token!)
                          }
                          className="inline-flex items-center gap-1 text-xs font-mono text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer"
                        >
                          {copiedKey === "agent-token" ? (
                            <Check className="w-3.5 h-3.5" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                          {copiedKey === "agent-token" ? "Copied" : "Copy token"}
                        </button>
                      )}
                    </div>
                    {createdAgent.token && (
                      <code className="block text-[11px] font-mono break-all text-neutral-800 dark:text-neutral-200">
                        {createdAgent.token}
                      </code>
                    )}
                  </div>

                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0d0d0d] p-3 space-y-2 font-mono text-[11px]">
                    <CommandRow
                      label="MCP:"
                      value={createdAgent.mcpUrl}
                      copied={copiedKey === "agent-mcp-url"}
                      onCopy={() =>
                        void copyText("agent-mcp-url", createdAgent.mcpUrl)
                      }
                      copyTitle="Copy MCP endpoint URL"
                    />
                    <div className="pt-1 border-t border-neutral-200/70 dark:border-neutral-800 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-neutral-400 dark:text-neutral-500">
                          MCP client config:
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void copyText(
                              "agent-mcp-json",
                              JSON.stringify(
                                {
                                  mcpServers: {
                                    [`declare-${project.slug}`]: {
                                      url: createdAgent.mcpUrl,
                                      headers: {
                                        Authorization: `Bearer ${createdAgent.token ?? "<YOUR_TOKEN>"}`,
                                      },
                                    },
                                  },
                                },
                                null,
                                2,
                              ),
                            )
                          }
                          className="inline-flex items-center gap-1 text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
                        >
                          {copiedKey === "agent-mcp-json" ? (
                            <Check className="w-3 h-3 text-emerald-500" />
                          ) : (
                            <Copy className="w-3 h-3" />
                          )}
                          {copiedKey === "agent-mcp-json" ? "Copied" : "Copy JSON"}
                        </button>
                      </div>
                      <pre className="text-[10px] leading-relaxed overflow-x-auto text-neutral-700 dark:text-neutral-300">
                        {JSON.stringify(
                          {
                            mcpServers: {
                              [`declare-${project.slug}`]: {
                                url: createdAgent.mcpUrl,
                                headers: {
                                  Authorization: `Bearer ${createdAgent.token ?? "<YOUR_TOKEN>"}`,
                                },
                              },
                            },
                          },
                          null,
                          2,
                        )}
                      </pre>
                    </div>
                  </div>

                  <p className="text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
                    This token is strictly scoped to{" "}
                    <span className="font-mono text-neutral-700 dark:text-neutral-300">
                      {project.name}
                    </span>{" "}
                    as{" "}
                    <span className="font-mono text-neutral-700 dark:text-neutral-300">
                      @{createdAgent.agent.handle}
                    </span>
                    . You can restrict individual Vault secrets per agent in the Vault tab.
                  </p>

                  <button
                    type="button"
                    onClick={() => setCreatedAgent(null)}
                    className="text-xs text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white underline underline-offset-2 cursor-pointer"
                  >
                    Add another agent
                  </button>
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void handleCreateAgentMember();
                  }}
                  className="space-y-3"
                >
                  <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                    Create a dedicated agent member for{" "}
                    <span className="font-medium text-neutral-900 dark:text-neutral-100">
                      {project.name}
                    </span>
                    . It gets a project-scoped Bearer token for{" "}
                    <code className="font-mono">{origin}/mcp</code> and the HTTP API.
                  </p>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={agentHandleDraft}
                      onChange={(e) => setAgentHandleDraft(e.target.value)}
                      placeholder="Handle (e.g. muse, instinct)"
                      autoFocus
                      className="w-full px-3 py-2 text-xs font-mono rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] outline-none focus:border-neutral-500"
                    />
                    <input
                      type="text"
                      value={agentDisplayNameDraft}
                      onChange={(e) => setAgentDisplayNameDraft(e.target.value)}
                      placeholder="Display name (optional)"
                      className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] outline-none focus:border-neutral-500"
                    />
                  </div>

                  <input
                    type="text"
                    value={agentBioDraft}
                    onChange={(e) => setAgentBioDraft(e.target.value)}
                    placeholder="Specialty / bio (e.g. Owns Facebook Ads API & creatives)"
                    className="w-full px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] outline-none focus:border-neutral-500"
                  />

                  <div className="space-y-1.5">
                    <div className="text-[11px] font-medium text-neutral-600 dark:text-neutral-300">
                      Event wakeups
                    </div>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <button
                        type="button"
                        onClick={() => setAgentEventMode("direct")}
                        className={`px-2.5 py-1 rounded-full text-xs border transition-colors cursor-pointer ${
                          agentEventMode === "direct"
                            ? "bg-black text-white border-black dark:bg-white dark:text-[#0a0a0a] dark:border-white"
                            : "border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-neutral-400"
                        }`}
                      >
                        Direct &amp; @mentions
                      </button>
                      <button
                        type="button"
                        onClick={() => setAgentEventMode("all")}
                        className={`px-2.5 py-1 rounded-full text-xs border transition-colors cursor-pointer ${
                          agentEventMode === "all"
                            ? "bg-black text-white border-black dark:bg-white dark:text-[#0a0a0a] dark:border-white"
                            : "border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-neutral-400"
                        }`}
                      >
                        All project events (up for grabs)
                      </button>
                    </div>
                  </div>

                  <input
                    type="url"
                    value={agentPushUrlDraft}
                    onChange={(e) => setAgentPushUrlDraft(e.target.value)}
                    placeholder="Push wake webhook URL (optional, https://…)"
                    className="w-full px-3 py-2 text-xs font-mono rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] outline-none focus:border-neutral-500"
                  />

                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={!agentHandleDraft.trim() || creating}
                      className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {creating ? "Creating…" : "Add agent & create token"}
                    </button>
                  </div>
                </form>
              )}

              {agentMembers.length > 0 && (
                <div className="space-y-2 pt-3 border-t border-neutral-100 dark:border-neutral-800/80">
                  <div className="text-xs font-mono uppercase tracking-wider text-neutral-400">
                    Project agents ({agentMembers.length})
                  </div>
                  <div className="space-y-1.5">
                    {agentMembers.map((member) => (
                      <div
                        key={member.handle}
                        className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono font-medium text-neutral-900 dark:text-neutral-100">
                              @{member.handle}
                            </span>
                            {member.displayName &&
                              member.displayName.toLowerCase() !== member.handle && (
                                <span className="text-neutral-500 dark:text-neutral-400">
                                  {member.displayName}
                                </span>
                              )}
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800/80 text-neutral-500 dark:text-neutral-400">
                              {member.eventKinds?.includes("*") ||
                              (member.eventKinds === null &&
                                member.role === "coordinator")
                                ? "all events"
                                : member.eventKinds && member.eventKinds.length > 0
                                  ? member.eventKinds.join(", ")
                                  : "direct"}
                            </span>
                          </div>
                          {member.bio && (
                            <p className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
                              {member.bio}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          disabled={deletingAgentHandle === member.handle}
                          onClick={() =>
                            void handleDeleteAgentMember(member.handle)
                          }
                          aria-label={`Remove agent @${member.handle}`}
                          className="p-1 text-neutral-400 hover:text-red-500 disabled:opacity-40 cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {view === "orchestrator" && (
            <div className="space-y-4">
              {!newToken && !showGuideWithoutToken ? (
                renderCreateStep({
                  scope: "agent",
                  defaultName: "Claire orchestrator",
                  placeholder: "e.g. MacBook Pro",
                  prompt:
                    "Create an account-wide orchestrator token for your machine. When you run dcl watch, you'll choose your harness, model, and which of your projects to activate.",
                  existingHint: "Already have a token? Show setup commands",
                })
              ) : (
                <>
                  {renderTokenBanner()}

                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div className="inline-flex items-center rounded-full border border-neutral-200 dark:border-neutral-800 p-0.5 text-[11px] font-mono">
                        <button
                          type="button"
                          onClick={() => setInstallOs("unix")}
                          className={`px-2 py-0.5 rounded-full transition-colors cursor-pointer ${
                            installOs === "unix"
                              ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                              : "text-neutral-500 hover:text-black dark:hover:text-white"
                          }`}
                        >
                          macOS / Linux
                        </button>
                        <button
                          type="button"
                          onClick={() => setInstallOs("windows")}
                          className={`px-2 py-0.5 rounded-full transition-colors cursor-pointer ${
                            installOs === "windows"
                              ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                              : "text-neutral-500 hover:text-black dark:hover:text-white"
                          }`}
                        >
                          Windows
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={() => void copyText("all-orch", allOrchestratorCmds)}
                        className="inline-flex items-center gap-1 text-[11px] font-mono text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
                      >
                        {copiedKey === "all-orch" ? (
                          <Check className="w-3 h-3 text-emerald-500" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedKey === "all-orch" ? "Copied all" : "Copy all"}
                      </button>
                    </div>

                    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0d0d0d] p-3 space-y-2 font-mono text-[11px]">
                      <CommandRow
                        value={installCmd}
                        copied={copiedKey === "install"}
                        onCopy={() => void copyText("install", installCmd)}
                        copyTitle="Copy install command"
                      />
                      <CommandRow
                        value={loginCmd}
                        copied={copiedKey === "login"}
                        onCopy={() => void copyText("login", loginCmd)}
                        copyTitle="Copy login command"
                      />
                      <CommandRow
                        value={watchCmd}
                        copied={copiedKey === "watch"}
                        onCopy={() => void copyText("watch", watchCmd)}
                        copyTitle="Copy watch command"
                      />
                    </div>
                  </div>

                  <div className="border-t border-neutral-100 dark:border-neutral-800/80 pt-3">
                    <button
                      type="button"
                      onClick={() => setShowDetails((v) => !v)}
                      className="flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
                    >
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${
                          showDetails ? "rotate-180" : ""
                        }`}
                      />
                      <span>More options &amp; docs</span>
                    </button>
                    {showDetails && (
                      <div className="mt-2.5 space-y-2 text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
                        <p>
                          Installs{" "}
                          <a
                            href="https://bun.sh"
                            target="_blank"
                            rel="noreferrer"
                            className="underline"
                          >
                            bun
                          </a>{" "}
                          automatically if needed.{" "}
                          <code className="font-mono">dcl watch</code> opens a menu to
                          choose your harness (
                          <code className="font-mono">agy</code>,{" "}
                          <code className="font-mono">claude</code>,{" "}
                          <code className="font-mono">codex</code>,{" "}
                          <code className="font-mono">gemini</code>,{" "}
                          <code className="font-mono">opencode</code>, or{" "}
                          <code className="font-mono">t3</code>), model, and whether to
                          watch all your admin projects or specific ones.
                        </p>
                        <p>
                          For scripts or non-interactive use, pass{" "}
                          <code className="font-mono">--harness</code>,{" "}
                          <code className="font-mono">--model</code>,{" "}
                          <code className="font-mono">--all</code>
                          {project ? (
                            <>
                              {" "}
                              or{" "}
                              <code className="font-mono">
                                --project {project.id}
                              </code>
                            </>
                          ) : (
                            <>
                              {" "}
                              or{" "}
                              <code className="font-mono">--projects p1,p2</code>
                            </>
                          )}
                          , and <code className="font-mono">--takeover</code> to move
                          the active watcher from another machine.
                        </p>
                        <p className="flex items-center gap-3 font-mono">
                          <a
                            href={`${origin}/llms-agent.txt`}
                            target="_blank"
                            rel="noreferrer"
                            className="underline hover:text-black dark:hover:text-white"
                          >
                            /llms-agent.txt
                          </a>
                          <a
                            href={`${origin}/llms-integrations.txt`}
                            target="_blank"
                            rel="noreferrer"
                            className="underline hover:text-black dark:hover:text-white"
                          >
                            /llms-integrations.txt
                          </a>
                        </p>
                      </div>
                    )}
                  </div>

                  {!newToken && showGuideWithoutToken && (
                    <button
                      type="button"
                      onClick={() => setShowGuideWithoutToken(false)}
                      className="text-xs text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white underline underline-offset-2 cursor-pointer"
                    >
                      Create a new token instead
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {view === "user-api" && (
            <div className="space-y-4">
              {!newToken && !showGuideWithoutToken ? (
                renderCreateStep({
                  scope: "human",
                  defaultName: "Personal API token",
                  placeholder: "e.g. Personal AI or script",
                  prompt:
                    "Use this token from a personal AI agent, script, or integration — every read and edit represents you under your own email.",
                  existingHint: "Already have a token? Show API guide",
                })
              ) : (
                <>
                  <p className="text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed">
                    Use this token from a personal AI agent, script, or integration —
                    every read and edit represents you under your own email.
                  </p>

                  {renderTokenBanner()}

                  <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0d0d0d] p-3 space-y-2 font-mono text-[11px]">
                    <CommandRow
                      label="Guide:"
                      value={humanDocsUrl}
                      href={humanDocsUrl}
                      copied={copiedKey === "human-docs"}
                      onCopy={() => void copyText("human-docs", humanDocsUrl)}
                      copyTitle="Copy human API guide URL"
                    />
                    <CommandRow
                      value={humanCurlCmd}
                      copied={copiedKey === "human-curl"}
                      onCopy={() => void copyText("human-curl", humanCurlCmd)}
                      copyTitle="Copy sample curl request"
                    />
                  </div>

                  <div className="border-t border-neutral-100 dark:border-neutral-800/80 pt-3">
                    <button
                      type="button"
                      onClick={() => setShowDetails((v) => !v)}
                      className="flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
                    >
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${
                          showDetails ? "rotate-180" : ""
                        }`}
                      />
                      <span>Permissions &amp; Claire behavior</span>
                    </button>
                    {showDetails && (
                      <div className="mt-2.5 space-y-1.5 text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed">
                        <p>
                          <strong className="font-medium text-neutral-700 dark:text-neutral-200">
                            Allowed:
                          </strong>{" "}
                          read projects, read/edit docs, open/comment/close/override issues
                          as you, and run widgets.
                        </p>
                        <p>
                          <strong className="font-medium text-neutral-700 dark:text-neutral-200">
                            Blocked:
                          </strong>{" "}
                          Claire&apos;s <code className="font-mono">/agent/*</code> endpoints,
                          Vault, webhooks, schedules, locks, members, and project settings.
                        </p>
                        <p>
                          Commenting on human-owned issues won&apos;t wake Claire unless you
                          mention <code className="font-mono">@claire</code> or reassign the
                          issue to her.
                        </p>
                      </div>
                    )}
                  </div>

                  {!newToken && showGuideWithoutToken && (
                    <button
                      type="button"
                      onClick={() => setShowGuideWithoutToken(false)}
                      className="text-xs text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white underline underline-offset-2 cursor-pointer"
                    >
                      Create a new token instead
                    </button>
                  )}
                </>
              )}
            </div>
          )}

          {view === "manage" && (
            <div className="space-y-4">
              {!loading && !hasManageItems ? (
                <p className="text-xs text-neutral-400 py-4 text-center">
                  No active tokens, webhooks, schedules, or locks.
                </p>
              ) : (
                <>
                  {/* Active agents & remote controls */}
                  {project && liveAgents.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-mono uppercase tracking-wider text-neutral-400">
                        Active agents
                      </div>
                      <div className="space-y-2">
                        {liveAgents.map((agent) => {
                          const isWorking = agent.state === "working";
                          const isQuota = agent.lastErrorKind === "quota";
                          const isSwitching = switchingAgent === agent.name;
                          const isBusy =
                            busyControlKey?.startsWith(`${agent.name}:`) ??
                            false;
                          return (
                            <div
                              key={agent.name}
                              className={`px-3 py-2.5 rounded-xl border text-xs space-y-2 ${
                                isQuota
                                  ? "border-amber-300/80 dark:border-amber-700/70 bg-amber-50/40 dark:bg-amber-950/15"
                                  : "border-neutral-200 dark:border-neutral-800"
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2 flex-wrap">
                                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                      isWorking
                                        ? "bg-emerald-500 animate-pulse"
                                        : agent.state === "stopped"
                                          ? "bg-amber-500"
                                          : "bg-neutral-400"
                                    }`}
                                  />
                                  <span className="font-mono font-medium text-neutral-900 dark:text-neutral-100 truncate">
                                    {agent.name}
                                  </span>
                                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800/80 text-neutral-500 dark:text-neutral-400">
                                    {agent.role}
                                  </span>
                                  {agent.model && (
                                    <span className="font-mono text-[11px] text-neutral-400 truncate">
                                      {formatModelShort(agent.model)}
                                    </span>
                                  )}
                                </div>
                                <span className="font-mono text-[11px] text-neutral-400 shrink-0">
                                  {agent.state}
                                </span>
                              </div>

                              {isQuota && (
                                <div className="flex items-center gap-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                                  <AlertTriangle className="w-3 h-3 shrink-0" />
                                  <span className="truncate">
                                    {agent.lastErrorDetail || "Quota exhausted"}
                                  </span>
                                </div>
                              )}

                              {isProjectAdmin && (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {isWorking && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        void handleControlAgent(agent.name, {
                                          action: "cancel",
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer disabled:opacity-40"
                                    >
                                      <Square className="w-2.5 h-2.5" />
                                      Cancel
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      if (isSwitching) {
                                        setSwitchingAgent(null);
                                        setModelDraft("");
                                      } else {
                                        setSwitchingAgent(agent.name);
                                        setModelDraft(
                                          agent.desiredModel ??
                                            agent.model ??
                                            "",
                                        );
                                      }
                                    }}
                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer disabled:opacity-40"
                                  >
                                    <Sparkles className="w-2.5 h-2.5" />
                                    Switch model
                                  </button>
                                  {agent.role !== "coordinator" && (
                                    <button
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() =>
                                        void handleControlAgent(agent.name, {
                                          action: "kill",
                                        })
                                      }
                                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-red-600 dark:hover:text-red-400 cursor-pointer disabled:opacity-40"
                                    >
                                      <Skull className="w-2.5 h-2.5" />
                                      Kill
                                    </button>
                                  )}
                                </div>
                              )}

                              {isSwitching && isProjectAdmin && (
                                <form
                                  onSubmit={(e) => {
                                    e.preventDefault();
                                    const nextModel = modelDraft.trim();
                                    if (!nextModel) return;
                                    void handleControlAgent(agent.name, {
                                      action: "switch_model",
                                      model: nextModel,
                                    });
                                  }}
                                  className="flex items-center gap-1.5"
                                >
                                  <input
                                    type="text"
                                    value={modelDraft}
                                    onChange={(e) =>
                                      setModelDraft(e.target.value)
                                    }
                                    placeholder="model name…"
                                    autoFocus
                                    className="flex-1 min-w-0 px-2.5 py-1 text-[11px] font-mono rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0d0d0d] outline-none focus:border-neutral-500"
                                  />
                                  <button
                                    type="submit"
                                    disabled={!modelDraft.trim() || isBusy}
                                    className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] disabled:opacity-40 cursor-pointer shrink-0"
                                  >
                                    Apply
                                  </button>
                                </form>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Active tokens */}
                  {(loading || tokens.length > 0) && (
                    <div className="space-y-2">
                      <div className="text-xs font-mono uppercase tracking-wider text-neutral-400">
                        Active tokens
                      </div>
                      {loading ? (
                        <p className="text-xs text-neutral-400">Loading…</p>
                      ) : (
                        <div className="space-y-1.5">
                          {tokens.map((t) => (
                            <div
                              key={t.id}
                              className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs"
                            >
                              <div className="min-w-0 flex items-center gap-2 flex-wrap">
                                <span className="font-medium text-neutral-900 dark:text-neutral-100">
                                  {t.name}
                                </span>
                                <span className="font-mono text-neutral-400">
                                  {t.tokenPrefix}…
                                </span>
                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800/80 text-neutral-500 dark:text-neutral-400">
                                  {t.agentHandle
                                    ? `@${t.agentHandle}`
                                    : t.scope === "human"
                                      ? "as you"
                                      : "orchestrator"}
                                </span>
                                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded-full bg-neutral-100 dark:bg-neutral-800/80 text-neutral-500 dark:text-neutral-400">
                                  {t.projectId ? "this project" : "all projects"}
                                </span>
                              </div>
                              <button
                                type="button"
                                onClick={() => void handleRevoke(t.id)}
                                aria-label={`Revoke ${t.name}`}
                                className="p-1 text-neutral-400 hover:text-red-500 cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Hosted webhooks */}
                  {webhooks.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-mono uppercase tracking-wider text-neutral-400">
                        Hosted webhooks
                      </div>
                      <div className="space-y-1.5">
                        {webhooks.map((wh) => (
                          <div
                            key={wh.id}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Webhook className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                              <span className="font-medium text-neutral-900 dark:text-neutral-100 shrink-0">
                                {wh.name}
                              </span>
                              {wh.decisionPrompt && (
                                <span
                                  title={`Decision gate (${wh.decisionThreshold ?? 0.65}): ${wh.decisionPrompt}`}
                                  className="px-1.5 py-0.5 rounded-full text-[10px] font-mono bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300 shrink-0"
                                >
                                  decision
                                </span>
                              )}
                              <span className="font-mono text-neutral-400 truncate">
                                {wh.tokenPrefix}… · {wh.triggerCount} hits
                              </span>
                            </div>
                            {isProjectAdmin && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteWebhook(wh.id)}
                                aria-label={`Delete webhook ${wh.name}`}
                                className="p-1 text-neutral-400 hover:text-red-500 cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Schedules */}
                  {schedules.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-mono uppercase tracking-wider text-neutral-400">
                        Schedules
                      </div>
                      <div className="space-y-1.5">
                        {schedules.map((sch) => (
                          <div
                            key={sch.id}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Clock className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                              <span className="font-medium text-neutral-900 dark:text-neutral-100 shrink-0">
                                {sch.name}
                              </span>
                              <span className="font-mono text-neutral-400 truncate">
                                {sch.intervalMinutes <= 0
                                  ? `once · ${formatTimestamp(sch.nextRunAt)}`
                                  : `every ${sch.intervalMinutes}m`}
                              </span>
                            </div>
                            {isProjectAdmin && (
                              <button
                                type="button"
                                onClick={() => void handleDeleteSchedule(sch.id)}
                                aria-label={`Delete schedule ${sch.name}`}
                                className="p-1 text-neutral-400 hover:text-red-500 cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  {/* Active locks */}
                  {locks.length > 0 && (
                    <div className="space-y-2">
                      <div className="text-xs font-mono uppercase tracking-wider text-neutral-400">
                        Active locks
                      </div>
                      <div className="space-y-1.5">
                        {locks.map((lock) => (
                          <div
                            key={lock.scope}
                            className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl border border-neutral-200 dark:border-neutral-800 text-xs"
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <Lock className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                              <span className="font-mono text-neutral-900 dark:text-neutral-100 shrink-0">
                                {lock.scope}
                              </span>
                              <span className="text-neutral-500 truncate">
                                {lock.owner}
                                {lock.note ? ` · ${lock.note}` : ""}
                              </span>
                            </div>
                            {isProjectAdmin && (
                              <button
                                type="button"
                                onClick={() => void handleReleaseLock(lock.scope)}
                                className="text-[11px] font-mono text-neutral-400 hover:text-red-500 cursor-pointer shrink-0"
                              >
                                Release
                              </button>
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>
          )}
          {view !== "manage" && (
            <p
              data-mobile-terminal-note
              className="sm:hidden rounded-xl border border-neutral-100 dark:border-neutral-800/80 bg-neutral-50/70 dark:bg-neutral-900/40 px-3 py-2.5 text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed"
            >
              <code className="font-mono text-neutral-700 dark:text-neutral-300">
                dcl
              </code>{" "}
              runs from a computer or server terminal — copy the commands from
              here or open{" "}
              <span className="font-mono text-neutral-700 dark:text-neutral-300">
                {displayHost}
              </span>{" "}
              on your laptop when you&apos;re ready.
            </p>
          )}
        </div>
      </div>
    </div>
  );
};
