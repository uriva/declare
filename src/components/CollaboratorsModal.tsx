import { useEffect, useState } from "react";
import {
  Bot,
  Check,
  ChevronDown,
  Clock,
  Copy,
  KeyRound,
  Lock,
  Plus,
  Terminal,
  Trash2,
  User,
  Webhook,
  X,
} from "lucide-react";
import { api, isProjectLimitError } from "../api";
import type {
  AgentMember,
  ApiTokenInfo,
  ProjectEntityActivity,
  ProjectLock,
  ProjectMember,
  ProjectMemberRole,
  ProjectSchedule,
  ProjectWebhook,
} from "../types";
import {
  formatFullTimestamp,
  formatTimestamp,
  formatUserHandle,
} from "../lib/format";

export interface GroupedProjectEntities {
  humanTokens: Record<string, ApiTokenInfo[]>;
  agentTokens: Record<string, ApiTokenInfo[]>;
  otherTokens: ApiTokenInfo[];
}

export const groupProjectTokens = (
  projectId: string,
  members: ReadonlyArray<Pick<ProjectMember, "email">>,
  agentMembers: ReadonlyArray<Pick<AgentMember, "handle">>,
  tokens: ReadonlyArray<ApiTokenInfo>,
): GroupedProjectEntities => {
  const humanSet = new Set(members.map((m) => m.email.trim().toLowerCase()));
  const agentSet = new Set(
    agentMembers.map((a) => a.handle.trim().toLowerCase()),
  );
  const humanTokens: Record<string, ApiTokenInfo[]> = {};
  const agentTokens: Record<string, ApiTokenInfo[]> = {};
  const otherTokens: ApiTokenInfo[] = [];

  for (const tok of tokens) {
    if (tok.revokedAt) continue;
    const handle = tok.agentHandle?.trim().toLowerCase() ?? "";
    const email = tok.userEmail.trim().toLowerCase();
    if (handle && tok.projectId === projectId && agentSet.has(handle)) {
      (agentTokens[handle] ??= []).push(tok);
      continue;
    }
    if (!handle && humanSet.has(email)) {
      (humanTokens[email] ??= []).push(tok);
      continue;
    }
    otherTokens.push(tok);
  }

  return { humanTokens, agentTokens, otherTokens };
};

interface CollaboratorsModalProps {
  projectId?: string | null;
  projectSlug?: string | null;
  projectName?: string | null;
  projectCount?: number;
  members?: ProjectMember[];
  agentMembers?: AgentMember[];
  projectTokens?: ApiTokenInfo[];
  entityActivity?: Record<string, ProjectEntityActivity>;
  webhooks?: ProjectWebhook[];
  schedules?: ProjectSchedule[];
  locks?: ProjectLock[];
  viewerEmail: string | null;
  viewerRole?: ProjectMemberRole;
  initialOpenAddAgent?: boolean;
  onClose: () => void;
  onCreateProject?: () => void;
  onUpgradeRequired?: () => void;
  onInvite?: (
    email: string,
    role: ProjectMemberRole,
  ) => Promise<{ emailSent: boolean; emailError?: string }>;
  onUpdateRole?: (email: string, role: ProjectMemberRole) => Promise<void>;
  onRemove?: (email: string) => Promise<void>;
  onUpdateAgent?: (
    currentHandle: string,
    input: { handle: string; displayName: string },
  ) => Promise<void>;
  onRemoveAgent?: (handle: string) => Promise<void>;
  onRevokeToken?: (token: ApiTokenInfo) => Promise<void>;
  onChanged?: () => void;
}

const RECENT_ACTIVE_WINDOW_MS = 2 * 60_000;

const ActivityMeta = ({
  activity,
  extra,
}: {
  activity?: ProjectEntityActivity;
  extra?: string | null;
}) => {
  const parts: Array<{ label: string; title?: string }> = [];
  if (activity?.lastSeenAt) {
    parts.push({
      label: `seen ${formatTimestamp(activity.lastSeenAt)}`,
      title: `Last active: ${formatFullTimestamp(activity.lastSeenAt)}`,
    });
  } else {
    parts.push({ label: "never seen" });
  }
  if (activity?.lastSentAt) {
    parts.push({
      label: `sent ${formatTimestamp(activity.lastSentAt)}`,
      title: `Last sent event/notification: ${formatFullTimestamp(activity.lastSentAt)}`,
    });
  }
  if (extra) {
    parts.push({ label: extra });
  }
  return (
    <div className="mt-0.5 flex items-center gap-1.5 flex-wrap text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
      {parts.map((part, idx) => (
        <span key={idx} className="inline-flex items-center gap-1.5">
          {idx > 0 && <span aria-hidden="true">·</span>}
          <span title={part.title}>{part.label}</span>
        </span>
      ))}
    </div>
  );
};

const KeyList = ({
  tokens,
  projectId,
  viewerEmail,
  isAdmin,
  busyKeyId,
  onRevoke,
}: {
  tokens: ApiTokenInfo[];
  projectId?: string | null;
  viewerEmail: string;
  isAdmin: boolean;
  busyKeyId: string | null;
  onRevoke?: (token: ApiTokenInfo) => Promise<void>;
}) => {
  if (tokens.length === 0) return null;
  return (
    <div className="mt-2 space-y-1">
      {tokens.map((tok) => {
        const isProjectScoped = Boolean(projectId && tok.projectId === projectId);
        const canRevoke =
          Boolean(onRevoke) &&
          (tok.userEmail.trim().toLowerCase() === viewerEmail ||
            (isAdmin && isProjectScoped));
        const scopeLabel = tok.agentHandle
          ? "project key"
          : tok.projectId
            ? "project key"
            : "all projects";
        return (
          <div
            key={tok.id}
            className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-neutral-50 dark:bg-neutral-900/70 border border-neutral-100 dark:border-neutral-800/80 text-[11px] font-mono"
          >
            <div className="min-w-0 flex items-center gap-1.5 text-neutral-600 dark:text-neutral-300 truncate">
              <KeyRound className="w-3 h-3 text-neutral-400 shrink-0" />
              <span className="truncate font-sans text-xs text-neutral-800 dark:text-neutral-200">
                {tok.name}
              </span>
              <span className="text-neutral-400 dark:text-neutral-500 shrink-0">
                {tok.tokenPrefix}…
              </span>
              <span className="px-1.5 py-0.2 rounded bg-neutral-200/70 dark:bg-neutral-800 text-[10px] text-neutral-500 dark:text-neutral-400 shrink-0">
                {scopeLabel}
              </span>
            </div>
            <div className="flex items-center gap-2 shrink-0 text-neutral-400 dark:text-neutral-500">
              <span
                title={
                  tok.lastUsedAt
                    ? `Last used: ${formatFullTimestamp(tok.lastUsedAt)}`
                    : `Created: ${formatFullTimestamp(tok.createdAt)}`
                }
              >
                {tok.lastUsedAt
                  ? `used ${formatTimestamp(tok.lastUsedAt)}`
                  : "unused"}
              </span>
              {canRevoke && (
                <button
                  type="button"
                  disabled={busyKeyId === tok.id}
                  onClick={() => onRevoke!(tok)}
                  className="font-sans text-[11px] text-neutral-400 hover:text-red-600 dark:text-neutral-500 dark:hover:text-red-400 disabled:opacity-40 cursor-pointer"
                >
                  {busyKeyId === tok.id ? "Revoking…" : "Revoke"}
                </button>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
};

const CopyLine = ({
  label,
  value,
  href,
  copied,
  onCopy,
  copyTitle,
}: {
  label?: string;
  value: string;
  href?: string;
  copied: boolean;
  onCopy: () => void;
  copyTitle: string;
}) => (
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

export const CollaboratorsModal = ({
  projectId = null,
  projectSlug = null,
  projectName = null,
  projectCount,
  members = [],
  agentMembers = [],
  projectTokens = [],
  entityActivity = {},
  webhooks = [],
  schedules = [],
  locks = [],
  viewerEmail,
  viewerRole = "admin",
  initialOpenAddAgent = false,
  onClose,
  onCreateProject,
  onUpgradeRequired,
  onInvite,
  onUpdateRole,
  onRemove,
  onUpdateAgent,
  onRemoveAgent,
  onRevokeToken,
  onChanged,
}: CollaboratorsModalProps) => {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<ProjectMemberRole>("member");
  const [busy, setBusy] = useState(false);
  const [busyEmail, setBusyEmail] = useState<string | null>(null);
  const [busyAgent, setBusyAgent] = useState<string | null>(null);
  const [editingAgentHandle, setEditingAgentHandle] = useState<string | null>(
    null,
  );
  const [editAgentHandleDraft, setEditAgentHandleDraft] = useState("");
  const [editAgentNameDraft, setEditAgentNameDraft] = useState("");
  const [busyKeyId, setBusyKeyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Add agent inline form (handle + display name only)
  const [showAddAgent, setShowAddAgent] = useState(initialOpenAddAgent);
  const [newAgentHandle, setNewAgentHandle] = useState(() => {
    if (!initialOpenAddAgent) return "";
    const hasClaire = agentMembers.some(
      (a) => a.handle.trim().toLowerCase() === "claire",
    );
    return hasClaire ? "" : "claire";
  });
  const [newAgentDisplayName, setNewAgentDisplayName] = useState(() => {
    if (!initialOpenAddAgent) return "";
    const hasClaire = agentMembers.some(
      (a) => a.handle.trim().toLowerCase() === "claire",
    );
    return hasClaire ? "" : "Claire";
  });
  const [creatingAgent, setCreatingAgent] = useState(false);

  // Per-agent inline connect panel (CLI command + mint MCP/API key)
  const [connectAgentHandle, setConnectAgentHandle] = useState<string | null>(
    null,
  );
  const [mintingAgentKey, setMintingAgentKey] = useState<string | null>(null);
  const [mintedAgentCreds, setMintedAgentCreds] = useState<{
    handle: string;
    token: string;
    mcpUrl: string;
  } | null>(null);

  // Personal API key creation (inline in Humans section or global mode)
  const [showPersonalKeyForm, setShowPersonalKeyForm] = useState(!projectId);
  const [personalKeyName, setPersonalKeyName] = useState("");
  const [creatingPersonalKey, setCreatingPersonalKey] = useState(false);
  const [newPersonalToken, setNewPersonalToken] = useState<string | null>(null);
  const [globalTokens, setGlobalTokens] = useState<ApiTokenInfo[]>([]);

  // Automation collapsible (webhooks / schedules / locks)
  const [showAutomation, setShowAutomation] = useState(false);

  const origin =
    typeof window !== "undefined" ? window.location.origin : "https://declare.uriv.me";
  const displayHost =
    typeof window !== "undefined" && window.location.host
      ? window.location.host
      : "declare.uriv.me";
  const hasProject = Boolean(projectId);
  const effectiveProjectCount = projectCount ?? (hasProject ? 1 : 0);
  const hasZeroProjects = effectiveProjectCount === 0;
  const isAdmin = !hasProject || viewerRole === "admin";
  const admins = members.filter((m) => m.role === "admin");
  const adminCount = admins.length;
  const normalizedViewer = viewerEmail?.trim().toLowerCase() ?? "";
  const now = Date.now();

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

  useEffect(() => {
    if (projectId) return;
    let cancelled = false;
    api
      .listTokens()
      .then((res) => {
        if (!cancelled) setGlobalTokens(res.tokens);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  const effectiveTokens = hasProject ? projectTokens : globalTokens;
  const { humanTokens, agentTokens, otherTokens } = groupProjectTokens(
    projectId ?? "",
    members,
    agentMembers,
    effectiveTokens,
  );
  const activeKeyCount = effectiveTokens.filter((t) => !t.revokedAt).length;
  const automationCount = webhooks.length + schedules.length + locks.length;

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const openAddAgentForm = () => {
    setError(null);
    setNotice(null);
    if (!showAddAgent) {
      const hasClaire = agentMembers.some(
        (a) => a.handle.trim().toLowerCase() === "claire",
      );
      if (!hasClaire && !newAgentHandle.trim() && !newAgentDisplayName.trim()) {
        setNewAgentHandle("claire");
        setNewAgentDisplayName("Claire");
      }
    }
    setShowAddAgent((v) => !v);
  };

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onInvite) return;
    const clean = email.trim().toLowerCase();
    if (!clean || busy) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await onInvite(clean, role);
      setEmail("");
      setRole("member");
      if (res.emailSent) {
        setNotice(`Invite email sent to ${clean}.`);
      } else {
        setError(
          `Added ${clean}, but invite email failed${res.emailError ? ` (${res.emailError})` : ""}.`,
        );
      }
    } catch (err) {
      if (isProjectLimitError(err) && onUpgradeRequired) {
        onUpgradeRequired();
        return;
      }
      setError(err instanceof Error ? err.message : "Could not invite user");
    } finally {
      setBusy(false);
    }
  };

  const handleResendInvite = async (member: ProjectMember) => {
    if (!onInvite || busyEmail || busy) return;
    setBusyEmail(member.email);
    setError(null);
    setNotice(null);
    try {
      const res = await onInvite(member.email, member.role);
      if (res.emailSent) {
        setNotice(`Re-sent invite email to ${member.email}.`);
      } else {
        setError(
          `Could not email ${member.email}${res.emailError ? ` (${res.emailError})` : ""}.`,
        );
      }
    } catch (err) {
      if (isProjectLimitError(err) && onUpgradeRequired) {
        onUpgradeRequired();
        return;
      }
      setError(
        err instanceof Error ? err.message : "Could not resend invite email",
      );
    } finally {
      setBusyEmail(null);
    }
  };

  const handleRoleToggle = async (member: ProjectMember) => {
    if (!onUpdateRole || busyEmail) return;
    const nextRole: ProjectMemberRole =
      member.role === "admin" ? "member" : "admin";
    setBusyEmail(member.email);
    setError(null);
    try {
      await onUpdateRole(member.email, nextRole);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update role");
    } finally {
      setBusyEmail(null);
    }
  };

  const handleRemove = async (member: ProjectMember) => {
    if (!onRemove || busyEmail) return;
    setBusyEmail(member.email);
    setError(null);
    try {
      await onRemove(member.email);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove user");
    } finally {
      setBusyEmail(null);
    }
  };

  const handleCreateAgent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!projectId || creatingAgent) return;
    const handle = newAgentHandle
      .trim()
      .toLowerCase()
      .replace(/^@+/, "");
    if (!handle) {
      setError("Enter a handle (e.g. claire, bob-marketing).");
      return;
    }
    if (agentMembers.some((a) => a.handle.trim().toLowerCase() === handle)) {
      setError(
        `An agent with handle @${handle} already exists on this project. Choose a different handle.`,
      );
      return;
    }
    const effectiveDisplayName =
      newAgentDisplayName.trim() ||
      handle.charAt(0).toUpperCase() + handle.slice(1);
    if (
      agentMembers.some(
        (a) =>
          a.displayName.trim().toLowerCase() ===
          effectiveDisplayName.toLowerCase(),
      )
    ) {
      setError(
        `An agent named "${effectiveDisplayName}" already exists on this project. Choose a different name.`,
      );
      return;
    }

    setCreatingAgent(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.createAgentMember(projectId, {
        handle,
        displayName: newAgentDisplayName.trim() || null,
        eventKinds: ["*"],
        createOnly: true,
        createToken: true,
      });
      setNewAgentHandle("");
      setNewAgentDisplayName("");
      setShowAddAgent(false);
      setConnectAgentHandle(res.agent.handle);
      if (res.token) {
        setMintedAgentCreds({
          handle: res.agent.handle,
          token: res.token,
          mcpUrl: res.mcpUrl,
        });
      }
      setNotice(`Added @${res.agent.handle}.`);
      onChanged?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not add project agent",
      );
    } finally {
      setCreatingAgent(false);
    }
  };

  const handleMintAgentKey = async (agent: AgentMember) => {
    if (!projectId || mintingAgentKey) return;
    setMintingAgentKey(agent.handle);
    setError(null);
    setNotice(null);
    try {
      const res = await api.createAgentMember(projectId, {
        handle: agent.handle,
        createToken: true,
      });
      setConnectAgentHandle(agent.handle);
      if (res.token) {
        setMintedAgentCreds({
          handle: agent.handle,
          token: res.token,
          mcpUrl: res.mcpUrl,
        });
      }
      onChanged?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not create agent key",
      );
    } finally {
      setMintingAgentKey(null);
    }
  };

  const handleSaveAgent = async (currentHandle: string) => {
    if (!onUpdateAgent || busyAgent) return;
    const nextHandle = editAgentHandleDraft
      .trim()
      .toLowerCase()
      .replace(/^@+/, "");
    if (!nextHandle) {
      setError("Handle cannot be empty.");
      return;
    }
    const nextDisplayName =
      editAgentNameDraft.trim() ||
      nextHandle.charAt(0).toUpperCase() + nextHandle.slice(1);
    const others = agentMembers.filter(
      (a) => a.handle.trim().toLowerCase() !== currentHandle.toLowerCase(),
    );
    if (others.some((a) => a.handle.trim().toLowerCase() === nextHandle)) {
      setError(
        `An agent with handle @${nextHandle} already exists on this project. Choose a different handle.`,
      );
      return;
    }
    if (
      others.some(
        (a) =>
          a.displayName.trim().toLowerCase() === nextDisplayName.toLowerCase(),
      )
    ) {
      setError(
        `An agent named "${nextDisplayName}" already exists on this project. Choose a different name.`,
      );
      return;
    }
    setBusyAgent(currentHandle);
    setError(null);
    setNotice(null);
    try {
      await onUpdateAgent(currentHandle, {
        handle: nextHandle,
        displayName: nextDisplayName,
      });
      setEditingAgentHandle(null);
      if (connectAgentHandle === currentHandle) {
        setConnectAgentHandle(nextHandle);
      }
      setNotice(`Updated agent to ${nextDisplayName} (@${nextHandle}).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update agent");
    } finally {
      setBusyAgent(null);
    }
  };

  const handleRemoveAgent = async (handle: string) => {
    if (!onRemoveAgent || busyAgent) return;
    setBusyAgent(handle);
    setError(null);
    setNotice(null);
    try {
      await onRemoveAgent(handle);
      if (connectAgentHandle === handle) setConnectAgentHandle(null);
      setNotice(`Removed @${handle} and revoked its project keys.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove agent");
    } finally {
      setBusyAgent(null);
    }
  };

  const handleCreatePersonalKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingPersonalKey) return;
    setCreatingPersonalKey(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.createToken({
        name: personalKeyName.trim() || "Personal API key",
        scope: "human",
      });
      setNewPersonalToken(res.token);
      setPersonalKeyName("");
      if (!projectId) {
        const listed = await api.listTokens();
        setGlobalTokens(listed.tokens);
      }
      onChanged?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not create personal key",
      );
    } finally {
      setCreatingPersonalKey(false);
    }
  };

  const handleRevokeToken = async (tok: ApiTokenInfo) => {
    if (busyKeyId) return;
    setBusyKeyId(tok.id);
    setError(null);
    setNotice(null);
    try {
      if (onRevokeToken) {
        await onRevokeToken(tok);
      } else {
        await api.revokeToken(tok.id);
        setGlobalTokens((prev) => prev.filter((t) => t.id !== tok.id));
      }
      setNotice(`Revoked key ${tok.name} (${tok.tokenPrefix}…).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not revoke key");
    } finally {
      setBusyKeyId(null);
    }
  };

  const handleDeleteWebhook = async (webhookId: string) => {
    if (!projectId) return;
    try {
      await api.deleteWebhook(projectId, webhookId);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete webhook");
    }
  };

  const handleDeleteSchedule = async (scheduleId: string) => {
    if (!projectId) return;
    try {
      await api.deleteSchedule(projectId, scheduleId);
      onChanged?.();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not delete schedule",
      );
    }
  };

  const handleReleaseLock = async (scope: string) => {
    if (!projectId) return;
    try {
      await api.releaseLock(projectId, scope);
      onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not release lock");
    }
  };

  const humanDocsUrl = `${origin}/llms-human.txt`;
  const humanCurlCmd = projectId
    ? `curl -s -H "Authorization: Bearer ${newPersonalToken ?? "<YOUR_TOKEN>"}" ${origin}/api/projects/${projectId}/state`
    : `curl -s -H "Authorization: Bearer ${newPersonalToken ?? "<YOUR_TOKEN>"}" ${origin}/api/projects`;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={hasProject ? "Members" : "Members & API"}
        className="bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 rounded-2xl w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden shadow-2xl"
      >
        <div className="px-5 py-4 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-medium text-neutral-950 dark:text-white truncate">
              {hasProject ? "Members" : "API & Agents"}
            </h2>
            <p className="text-xs font-mono text-neutral-400 dark:text-neutral-500 truncate">
              {hasProject
                ? `${projectName} · ${members.length} ${members.length === 1 ? "human" : "humans"} · ${agentMembers.length} ${agentMembers.length === 1 ? "agent" : "agents"} · ${activeKeyCount} ${activeKeyCount === 1 ? "key" : "keys"}`
                : hasZeroProjects
                  ? "Create a project first to connect an agent"
                  : `${activeKeyCount} personal ${activeKeyCount === 1 ? "key" : "keys"}`}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1 text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-6 overflow-y-auto">
          {notice && (
            <div className="text-xs text-neutral-600 dark:text-neutral-300">
              {notice}
            </div>
          )}

          {error && (
            <div className="text-xs text-red-600 dark:text-red-400">
              {error}
            </div>
          )}

          {hasZeroProjects && (
            <div
              data-zero-project-callout
              className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/80 dark:bg-neutral-900/50 p-3.5 space-y-2.5"
            >
              <div className="space-y-1">
                <p className="text-xs font-medium text-neutral-900 dark:text-neutral-100">
                  Create your first project first
                </p>
                <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                  Create a project before connecting an agent so it has a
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

          {/* Humans */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                <User className="w-3.5 h-3.5" />
                <span>
                  {hasProject ? `Humans (${members.length})` : "Personal API"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setError(null);
                  setShowPersonalKeyForm((v) => !v);
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-200 hover:border-black dark:hover:border-white transition-colors cursor-pointer"
              >
                <KeyRound className="w-3 h-3" />
                <span>Personal API key</span>
              </button>
            </div>

            {showPersonalKeyForm && (
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-[#0d0d0d] p-3 space-y-2.5">
                <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                  Act as yourself via the HTTP API or{" "}
                  <code className="font-mono">dcl login</code>. Edits and
                  comments appear under your own email.
                </p>
                <form
                  onSubmit={(e) => void handleCreatePersonalKey(e)}
                  className="flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={personalKeyName}
                    onChange={(e) => setPersonalKeyName(e.target.value)}
                    placeholder="Key label (e.g. Laptop CLI or script)"
                    className="flex-1 min-w-0 px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] outline-none focus:border-neutral-500"
                  />
                  <button
                    type="submit"
                    disabled={creatingPersonalKey}
                    className="px-3 py-1.5 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] disabled:opacity-40 cursor-pointer shrink-0"
                  >
                    {creatingPersonalKey ? "Creating…" : "Create key"}
                  </button>
                </form>

                {newPersonalToken && (
                  <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 p-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-medium text-emerald-900 dark:text-emerald-200">
                        Key created (shown once)
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void copyText("personal-tok", newPersonalToken)
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer"
                      >
                        {copiedKey === "personal-tok" ? (
                          <Check className="w-3 h-3" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        {copiedKey === "personal-tok" ? "Copied" : "Copy"}
                      </button>
                    </div>
                    <code className="block text-[11px] font-mono break-all text-neutral-800 dark:text-neutral-200">
                      {newPersonalToken}
                    </code>
                  </div>
                )}

                <div className="space-y-1.5 font-mono text-[11px] pt-1 border-t border-neutral-200/70 dark:border-neutral-800">
                  <CopyLine
                    label="Guide:"
                    value={humanDocsUrl}
                    href={humanDocsUrl}
                    copied={copiedKey === "human-docs"}
                    onCopy={() => void copyText("human-docs", humanDocsUrl)}
                    copyTitle="Copy human API guide URL"
                  />
                  <CopyLine
                    value={humanCurlCmd}
                    copied={copiedKey === "human-curl"}
                    onCopy={() => void copyText("human-curl", humanCurlCmd)}
                    copyTitle="Copy sample curl request"
                  />
                </div>
              </div>
            )}

            {hasProject ? (
              <>
                {isAdmin && onInvite ? (
                  <form onSubmit={handleInvite} className="space-y-2">
                    <div className="flex gap-2">
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="Invite teammate by email…"
                        className="flex-1 min-w-0 px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-800 bg-transparent text-neutral-900 dark:text-neutral-100 placeholder:text-neutral-400 focus:outline-none focus:border-neutral-400 dark:focus:border-neutral-600"
                      />
                      <select
                        value={role}
                        onChange={(e) =>
                          setRole(e.target.value as ProjectMemberRole)
                        }
                        aria-label="Member role"
                        className="px-2.5 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] text-neutral-800 dark:text-neutral-200 focus:outline-none"
                      >
                        <option value="member">Collaborator</option>
                        <option value="admin">Admin</option>
                      </select>
                      <button
                        type="submit"
                        disabled={!email.trim() || busy}
                        className="px-4 py-2 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] disabled:opacity-30 cursor-pointer shrink-0"
                      >
                        {busy ? "Inviting…" : "Invite"}
                      </button>
                    </div>
                  </form>
                ) : (
                  <p className="text-xs text-neutral-400 dark:text-neutral-500">
                    Only project admins can invite or remove members.
                  </p>
                )}

                <div className="divide-y divide-neutral-100 dark:divide-neutral-800/80 border-t border-neutral-100 dark:border-neutral-800/80">
                  {members.map((m) => {
                    const emailKey = m.email.trim().toLowerCase();
                    const isYou = emailKey === normalizedViewer;
                    const isSoleAdmin = m.role === "admin" && adminCount <= 1;
                    const rowBusy = busyEmail === m.email;
                    const tokens = humanTokens[emailKey] ?? [];
                    const activity = entityActivity[`human:${emailKey}`];

                    return (
                      <div key={m.email} className="py-3">
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 text-sm text-neutral-900 dark:text-neutral-100 truncate">
                              <span className="font-medium truncate">
                                {formatUserHandle(m.email)}
                              </span>
                              {isYou && (
                                <span className="text-xs font-mono text-neutral-400 dark:text-neutral-500">
                                  (you)
                                </span>
                              )}
                              <span
                                className={`px-2 py-0.5 rounded-full text-[11px] font-mono ${
                                  m.role === "admin"
                                    ? "bg-neutral-900 text-white dark:bg-white dark:text-[#0a0a0a]"
                                    : "border border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400"
                                }`}
                              >
                                {m.role === "admin" ? "admin" : "collaborator"}
                              </span>
                            </div>
                            <div className="text-xs font-mono text-neutral-400 dark:text-neutral-500 truncate">
                              {m.email}
                            </div>
                            <ActivityMeta activity={activity} />
                          </div>

                          {isAdmin && (
                            <div className="flex items-center gap-2 shrink-0 pt-0.5">
                              {!isYou && onInvite && (
                                <button
                                  type="button"
                                  disabled={rowBusy || busy}
                                  onClick={() => void handleResendInvite(m)}
                                  className="text-xs text-neutral-400 hover:text-black dark:text-neutral-500 dark:hover:text-white disabled:opacity-40 cursor-pointer"
                                >
                                  Resend
                                </button>
                              )}
                              {!isSoleAdmin && (
                                <>
                                  {onUpdateRole && (
                                    <button
                                      type="button"
                                      disabled={rowBusy || busy}
                                      onClick={() => void handleRoleToggle(m)}
                                      className="text-xs text-neutral-400 hover:text-black dark:text-neutral-500 dark:hover:text-white disabled:opacity-40 cursor-pointer"
                                    >
                                      {m.role === "admin"
                                        ? "Demote"
                                        : "Make admin"}
                                    </button>
                                  )}
                                  {onRemove && (
                                    <button
                                      type="button"
                                      disabled={rowBusy || busy}
                                      onClick={() => void handleRemove(m)}
                                      className="text-xs text-neutral-400 hover:text-red-600 dark:text-neutral-500 dark:hover:text-red-400 disabled:opacity-40 cursor-pointer"
                                    >
                                      Remove
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                          )}
                        </div>
                        <KeyList
                          tokens={tokens}
                          projectId={projectId}
                          viewerEmail={normalizedViewer}
                          isAdmin={isAdmin}
                          busyKeyId={busyKeyId}
                          onRevoke={handleRevokeToken}
                        />
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              globalTokens.filter((t) => !t.revokedAt).length > 0 && (
                <KeyList
                  tokens={globalTokens.filter((t) => !t.revokedAt)}
                  projectId={null}
                  viewerEmail={normalizedViewer}
                  isAdmin={true}
                  busyKeyId={busyKeyId}
                  onRevoke={handleRevokeToken}
                />
              )
            )}
          </section>

          {/* Agents (project-scoped) */}
          {hasProject && (
            <section className="space-y-2.5 pt-2 border-t border-neutral-100 dark:border-neutral-800/80">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                  <Bot className="w-3.5 h-3.5" />
                  <span>Agents ({agentMembers.length})</span>
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={openAddAgentForm}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-200 hover:border-black dark:hover:border-white transition-colors cursor-pointer"
                  >
                    <Plus className="w-3 h-3" />
                    <span>{showAddAgent ? "Cancel" : "Add agent"}</span>
                  </button>
                )}
              </div>

              {showAddAgent && isAdmin && (
                <form
                  onSubmit={(e) => void handleCreateAgent(e)}
                  className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/60 dark:bg-[#0d0d0d] p-3 space-y-2.5"
                >
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <label className="space-y-1">
                      <span className="block text-[11px] text-neutral-500 dark:text-neutral-400">
                        Handle
                      </span>
                      <input
                        type="text"
                        value={newAgentHandle}
                        onChange={(e) => setNewAgentHandle(e.target.value)}
                        placeholder="e.g. claire, bob-marketing"
                        autoFocus
                        className="w-full px-3 py-1.5 text-xs font-mono rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] outline-none focus:border-neutral-500"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="block text-[11px] text-neutral-500 dark:text-neutral-400">
                        Display name
                      </span>
                      <input
                        type="text"
                        value={newAgentDisplayName}
                        onChange={(e) => setNewAgentDisplayName(e.target.value)}
                        placeholder="e.g. Claire, Bob from marketing"
                        className="w-full px-3 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] outline-none focus:border-neutral-500"
                      />
                    </label>
                  </div>
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      disabled={!newAgentHandle.trim() || creatingAgent}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-40 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {creatingAgent ? "Adding…" : "Add agent & create key"}
                    </button>
                  </div>
                </form>
              )}

              {agentMembers.length === 0 ? (
                <p className="text-xs text-neutral-400 dark:text-neutral-500 py-1">
                  No agents on this project yet.
                </p>
              ) : (
                <div className="divide-y divide-neutral-100 dark:divide-neutral-800/80 border-t border-neutral-100 dark:border-neutral-800/80">
                  {agentMembers.map((agent) => {
                    const handleKey = agent.handle.trim().toLowerCase();
                    const tokens = agentTokens[handleKey] ?? [];
                    const activity = entityActivity[`agent:${handleKey}`];
                    const isActiveRecently =
                      agent.state === "working" ||
                      (activity?.lastSeenAt != null &&
                        now - activity.lastSeenAt <= RECENT_ACTIVE_WINDOW_MS);
                    const vaultLabel =
                      agent.allowedSecrets === null
                        ? "all secrets"
                        : agent.allowedSecrets.length === 0
                          ? "no secrets"
                          : `${agent.allowedSecrets.length} ${agent.allowedSecrets.length === 1 ? "secret" : "secrets"}`;
                    const showDisplayName =
                      agent.displayName &&
                      agent.displayName.trim().toLowerCase() !== handleKey;
                    const isEditing = editingAgentHandle === agent.handle;
                    const isConnecting = connectAgentHandle === agent.handle;
                    const mintedForThis =
                      mintedAgentCreds?.handle === agent.handle
                        ? mintedAgentCreds
                        : null;
                    const watchCmd = `dcl watch -p ${projectSlug || projectId} --agent ${agent.handle}`;
                    const installCmd = `curl -fsSL ${origin}/install.sh | sh`;
                    const mcpUrl = mintedForThis?.mcpUrl ?? `${origin}/mcp`;
                    const mcpJson = JSON.stringify(
                      {
                        mcpServers: {
                          [`declare-${projectSlug || projectId}`]: {
                            url: mcpUrl,
                            headers: {
                              Authorization: `Bearer ${mintedForThis?.token ?? "<YOUR_AGENT_KEY>"}`,
                            },
                          },
                        },
                      },
                      null,
                      2,
                    );

                    return (
                      <div key={agent.handle} className="py-3">
                        {isEditing ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void handleSaveAgent(agent.handle);
                            }}
                            className="space-y-2 pb-1"
                          >
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                              <input
                                type="text"
                                value={editAgentHandleDraft}
                                onChange={(e) =>
                                  setEditAgentHandleDraft(e.target.value)
                                }
                                placeholder="Handle"
                                aria-label="Edit agent handle"
                                className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] outline-none focus:border-neutral-500"
                              />
                              <input
                                type="text"
                                value={editAgentNameDraft}
                                onChange={(e) =>
                                  setEditAgentNameDraft(e.target.value)
                                }
                                placeholder="Display name"
                                aria-label="Edit agent display name"
                                className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] outline-none focus:border-neutral-500"
                              />
                            </div>
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                disabled={busyAgent === agent.handle}
                                onClick={() => setEditingAgentHandle(null)}
                                className="text-xs text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                disabled={
                                  busyAgent === agent.handle ||
                                  !editAgentHandleDraft.trim()
                                }
                                className="px-3 py-1 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] disabled:opacity-40 cursor-pointer"
                              >
                                {busyAgent === agent.handle
                                  ? "Saving…"
                                  : "Save"}
                              </button>
                            </div>
                          </form>
                        ) : (
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 text-sm text-neutral-900 dark:text-neutral-100 flex-wrap">
                                <span
                                  className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                                    isActiveRecently
                                      ? "bg-emerald-500"
                                      : "bg-neutral-300 dark:bg-neutral-700"
                                  }`}
                                  title={
                                    agent.state === "working"
                                      ? "Working now"
                                      : isActiveRecently
                                        ? "Active recently"
                                        : "Idle"
                                  }
                                />
                                <span className="font-mono font-medium">
                                  @{agent.handle}
                                </span>
                                {showDisplayName && (
                                  <span className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                                    {agent.displayName}
                                  </span>
                                )}
                                {agent.provider && (
                                  <span className="px-2 py-0.5 rounded-full text-[11px] font-mono border border-neutral-200 dark:border-neutral-800 text-neutral-500 dark:text-neutral-400">
                                    {agent.provider}
                                  </span>
                                )}
                              </div>
                              <ActivityMeta
                                activity={activity}
                                extra={vaultLabel}
                              />
                            </div>

                            {isAdmin && (
                              <div className="flex items-center gap-2 shrink-0 pt-0.5">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setError(null);
                                    setConnectAgentHandle((prev) =>
                                      prev === agent.handle
                                        ? null
                                        : agent.handle,
                                    );
                                  }}
                                  className="text-xs text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white cursor-pointer"
                                >
                                  {isConnecting ? "Hide" : "Connect"}
                                </button>
                                {onUpdateAgent && (
                                  <button
                                    type="button"
                                    disabled={busyAgent === agent.handle}
                                    onClick={() => {
                                      setError(null);
                                      setEditingAgentHandle(agent.handle);
                                      setEditAgentHandleDraft(agent.handle);
                                      setEditAgentNameDraft(agent.displayName);
                                    }}
                                    aria-label={`Edit agent @${agent.handle}`}
                                    className="text-xs text-neutral-400 hover:text-black dark:text-neutral-500 dark:hover:text-white disabled:opacity-40 cursor-pointer"
                                  >
                                    Edit
                                  </button>
                                )}
                                {onRemoveAgent && (
                                  <button
                                    type="button"
                                    disabled={busyAgent === agent.handle}
                                    onClick={() =>
                                      void handleRemoveAgent(agent.handle)
                                    }
                                    className="text-xs text-neutral-400 hover:text-red-600 dark:text-neutral-500 dark:hover:text-red-400 disabled:opacity-40 cursor-pointer"
                                  >
                                    {busyAgent === agent.handle
                                      ? "Removing…"
                                      : "Remove"}
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {isConnecting && isAdmin && (
                          <div className="mt-2.5 rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0d0d0d] p-3 space-y-2.5">
                            <div className="space-y-1.5 font-mono text-[11px]">
                              <div className="flex items-center gap-1.5 font-sans text-[11px] font-medium text-neutral-700 dark:text-neutral-200">
                                <Terminal className="w-3 h-3 text-neutral-400" />
                                <span>Connect local harness (CLI)</span>
                              </div>
                              <CopyLine
                                label="1."
                                value={installCmd}
                                copied={copiedKey === `install-${agent.handle}`}
                                onCopy={() =>
                                  void copyText(
                                    `install-${agent.handle}`,
                                    installCmd,
                                  )
                                }
                                copyTitle="Copy CLI install command"
                              />
                              <CopyLine
                                label="2."
                                value={watchCmd}
                                copied={copiedKey === `watch-${agent.handle}`}
                                onCopy={() =>
                                  void copyText(
                                    `watch-${agent.handle}`,
                                    watchCmd,
                                  )
                                }
                                copyTitle="Copy dcl watch command"
                              />
                            </div>

                            <div className="pt-2 border-t border-neutral-200/70 dark:border-neutral-800 space-y-2">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] font-medium text-neutral-700 dark:text-neutral-200">
                                  MCP / API key for @{agent.handle}
                                </span>
                                <button
                                  type="button"
                                  disabled={mintingAgentKey === agent.handle}
                                  onClick={() => void handleMintAgentKey(agent)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#111111] text-neutral-700 dark:text-neutral-200 hover:border-black dark:hover:border-white disabled:opacity-40 cursor-pointer"
                                >
                                  <KeyRound className="w-3 h-3" />
                                  {mintingAgentKey === agent.handle
                                    ? "Creating…"
                                    : "Create key"}
                                </button>
                              </div>

                              {mintedForThis && (
                                <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 p-2.5 space-y-1">
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="text-[11px] font-medium text-emerald-900 dark:text-emerald-200">
                                      Key created (shown once)
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        void copyText(
                                          `agent-tok-${agent.handle}`,
                                          mintedForThis.token,
                                        )
                                      }
                                      className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-700 dark:text-emerald-300 hover:underline cursor-pointer"
                                    >
                                      {copiedKey ===
                                      `agent-tok-${agent.handle}` ? (
                                        <Check className="w-3 h-3" />
                                      ) : (
                                        <Copy className="w-3 h-3" />
                                      )}
                                      {copiedKey ===
                                      `agent-tok-${agent.handle}`
                                        ? "Copied"
                                        : "Copy"}
                                    </button>
                                  </div>
                                  <code className="block text-[11px] font-mono break-all text-neutral-800 dark:text-neutral-200">
                                    {mintedForThis.token}
                                  </code>
                                </div>
                              )}

                              <div className="space-y-1 font-mono text-[11px]">
                                <CopyLine
                                  label="MCP:"
                                  value={mcpUrl}
                                  copied={copiedKey === `mcp-${agent.handle}`}
                                  onCopy={() =>
                                    void copyText(`mcp-${agent.handle}`, mcpUrl)
                                  }
                                  copyTitle="Copy MCP URL"
                                />
                                <div className="flex items-center justify-between gap-2 pt-1">
                                  <span className="text-[10px] text-neutral-400">
                                    MCP client JSON:
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      void copyText(
                                        `mcp-json-${agent.handle}`,
                                        mcpJson,
                                      )
                                    }
                                    className="inline-flex items-center gap-1 text-[10px] text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
                                  >
                                    {copiedKey ===
                                    `mcp-json-${agent.handle}` ? (
                                      <Check className="w-3 h-3 text-emerald-500" />
                                    ) : (
                                      <Copy className="w-3 h-3" />
                                    )}
                                    {copiedKey === `mcp-json-${agent.handle}`
                                      ? "Copied"
                                      : "Copy JSON"}
                                  </button>
                                </div>
                                <pre className="text-[10px] leading-relaxed overflow-x-auto text-neutral-700 dark:text-neutral-300">
                                  {mcpJson}
                                </pre>
                              </div>
                            </div>
                          </div>
                        )}

                        {tokens.length > 0 ? (
                          <KeyList
                            tokens={tokens}
                            projectId={projectId}
                            viewerEmail={normalizedViewer}
                            isAdmin={isAdmin}
                            busyKeyId={busyKeyId}
                            onRevoke={handleRevokeToken}
                          />
                        ) : (
                          <div className="mt-1.5 text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
                            no active keys
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          )}

          {/* Other project keys not tied to a listed human/agent */}
          {hasProject && otherTokens.length > 0 && (
            <section className="space-y-2 pt-2 border-t border-neutral-100 dark:border-neutral-800/80">
              <div className="flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                <KeyRound className="w-3.5 h-3.5" />
                <span>Other keys ({otherTokens.length})</span>
              </div>
              <KeyList
                tokens={otherTokens}
                projectId={projectId}
                viewerEmail={normalizedViewer}
                isAdmin={isAdmin}
                busyKeyId={busyKeyId}
                onRevoke={handleRevokeToken}
              />
            </section>
          )}

          {/* Project automation (webhooks, schedules, locks) — only shown if present */}
          {hasProject && automationCount > 0 && (
            <section className="pt-2 border-t border-neutral-100 dark:border-neutral-800/80 space-y-2.5">
              <button
                type="button"
                onClick={() => setShowAutomation((v) => !v)}
                className="w-full flex items-center justify-between gap-2 text-xs font-mono uppercase tracking-wider text-neutral-500 dark:text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
              >
                <span>Automation ({automationCount})</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 transition-transform ${showAutomation ? "rotate-180" : ""}`}
                />
              </button>

              {showAutomation && (
                <div className="space-y-3">
                  {webhooks.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-mono text-neutral-400">
                        Webhooks
                      </div>
                      {webhooks.map((wh) => (
                        <div
                          key={wh.id}
                          className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Webhook className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                            <span className="font-medium truncate">
                              {wh.name}
                            </span>
                            <span className="font-mono text-[11px] text-neutral-400 shrink-0">
                              {wh.triggerCount} hits
                            </span>
                          </div>
                          {isAdmin && (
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
                  )}

                  {schedules.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-mono text-neutral-400">
                        Schedules
                      </div>
                      {schedules.map((sch) => (
                        <div
                          key={sch.id}
                          className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Clock className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                            <span className="font-medium truncate">
                              {sch.name}
                            </span>
                            <span className="font-mono text-[11px] text-neutral-400 shrink-0">
                              {sch.intervalMinutes <= 0
                                ? `once · ${formatTimestamp(sch.nextRunAt)}`
                                : `every ${sch.intervalMinutes}m`}
                            </span>
                          </div>
                          {isAdmin && (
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
                  )}

                  {locks.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-mono text-neutral-400">
                        Locks
                      </div>
                      {locks.map((lk) => (
                        <div
                          key={lk.scope}
                          className="flex items-center justify-between gap-2 px-3 py-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-xs"
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Lock className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                            <span className="font-mono truncate">
                              {lk.scope}
                            </span>
                            <span className="text-neutral-400 shrink-0">
                              by {lk.owner}
                            </span>
                          </div>
                          {isAdmin && (
                            <button
                              type="button"
                              onClick={() => void handleReleaseLock(lk.scope)}
                              className="text-[11px] text-neutral-400 hover:text-red-500 cursor-pointer shrink-0"
                            >
                              Release
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          <p
            data-mobile-terminal-note="true"
            className="sm:hidden rounded-xl border border-neutral-100 dark:border-neutral-800/80 bg-neutral-50/70 dark:bg-neutral-900/40 px-3 py-2.5 text-[11px] text-neutral-500 dark:text-neutral-400 leading-relaxed"
          >
            Copy an MCP config or API key here, or open{" "}
            <span className="font-mono text-neutral-700 dark:text-neutral-300">
              {displayHost}
            </span>{" "}
            on your laptop when you&apos;re ready to connect a local harness.
          </p>
        </div>
      </div>
    </div>
  );
};
