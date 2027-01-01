import { useState } from "react";
import { Bot, KeyRound, Plus, User, X } from "lucide-react";
import { isProjectLimitError } from "../api";
import type {
  AgentMember,
  ApiTokenInfo,
  ProjectEntityActivity,
  ProjectMember,
  ProjectMemberRole,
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
  projectId: string;
  projectName: string;
  members: ProjectMember[];
  agentMembers?: AgentMember[];
  projectTokens?: ApiTokenInfo[];
  entityActivity?: Record<string, ProjectEntityActivity>;
  viewerEmail: string | null;
  viewerRole: ProjectMemberRole;
  onClose: () => void;
  onUpgradeRequired?: () => void;
  onInvite: (
    email: string,
    role: ProjectMemberRole,
  ) => Promise<{ emailSent: boolean; emailError?: string }>;
  onUpdateRole: (email: string, role: ProjectMemberRole) => Promise<void>;
  onRemove: (email: string) => Promise<void>;
  onUpdateAgent?: (
    currentHandle: string,
    input: { handle: string; displayName: string },
  ) => Promise<void>;
  onRemoveAgent?: (handle: string) => Promise<void>;
  onRevokeToken?: (token: ApiTokenInfo) => Promise<void>;
  onConnectAgent?: () => void;
}

const RECENT_ACTIVE_WINDOW_MS = 2 * 60_000;

const ActivityMeta = ({
  activity,
  extra,
}: {
  activity?: ProjectEntityActivity;
  extra?: string | null;
}) => {
  const seenAt = activity?.lastSeenAt ?? null;
  const sentAt = activity?.lastSentAt ?? null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
      <span title={seenAt ? `Last active: ${formatFullTimestamp(seenAt)}` : undefined}>
        {seenAt ? `seen ${formatTimestamp(seenAt)}` : "never seen"}
      </span>
      <span aria-hidden="true">·</span>
      <span title={sentAt ? `Last sent to them: ${formatFullTimestamp(sentAt)}` : undefined}>
        {sentAt ? `sent ${formatTimestamp(sentAt)}` : "nothing sent"}
      </span>
      {extra && (
        <>
          <span aria-hidden="true">·</span>
          <span>{extra}</span>
        </>
      )}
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
  projectId: string;
  viewerEmail: string;
  isAdmin: boolean;
  busyKeyId: string | null;
  onRevoke?: (token: ApiTokenInfo) => void;
}) => {
  if (tokens.length === 0) return null;
  return (
    <div className="mt-2 space-y-1">
      {tokens.map((tok) => {
        const isOwner = tok.userEmail.trim().toLowerCase() === viewerEmail;
        const canRevoke =
          Boolean(onRevoke) &&
          (isOwner || (isAdmin && tok.projectId === projectId));
        const scopeLabel =
          tok.projectId === null
            ? tok.scope === "human"
              ? "personal · all projects"
              : "all projects"
            : tok.agentHandle
              ? "project key"
              : "project · all";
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

export const CollaboratorsModal = ({
  projectId,
  projectName,
  members,
  agentMembers = [],
  projectTokens = [],
  entityActivity = {},
  viewerEmail,
  viewerRole,
  onClose,
  onUpgradeRequired,
  onInvite,
  onUpdateRole,
  onRemove,
  onUpdateAgent,
  onRemoveAgent,
  onRevokeToken,
  onConnectAgent,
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

  const isAdmin = viewerRole === "admin";
  const admins = members.filter((m) => m.role === "admin");
  const adminCount = admins.length;
  const normalizedViewer = viewerEmail?.trim().toLowerCase() ?? "";
  const now = Date.now();

  const { humanTokens, agentTokens, otherTokens } = groupProjectTokens(
    projectId,
    members,
    agentMembers,
    projectTokens,
  );
  const activeKeyCount = projectTokens.filter((t) => !t.revokedAt).length;

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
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
    if (busyEmail || busy) return;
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
    if (busyEmail) return;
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
    if (busyEmail) return;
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
    setBusyAgent(currentHandle);
    setError(null);
    setNotice(null);
    try {
      await onUpdateAgent(currentHandle, {
        handle: nextHandle,
        displayName: nextDisplayName,
      });
      setEditingAgentHandle(null);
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
      setNotice(`Removed @${handle} and revoked its project keys.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not remove agent");
    } finally {
      setBusyAgent(null);
    }
  };

  const handleRevokeToken = async (tok: ApiTokenInfo) => {
    if (!onRevokeToken || busyKeyId) return;
    setBusyKeyId(tok.id);
    setError(null);
    setNotice(null);
    try {
      await onRevokeToken(tok);
      setNotice(`Revoked key ${tok.name} (${tok.tokenPrefix}…).`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not revoke key");
    } finally {
      setBusyKeyId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 rounded-2xl w-full max-w-lg max-h-[85vh] flex flex-col overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h2 className="text-base font-medium text-neutral-950 dark:text-white truncate">
              Members
            </h2>
            <p className="text-xs font-mono text-neutral-400 dark:text-neutral-500 truncate">
              {projectName} · {members.length}{" "}
              {members.length === 1 ? "human" : "humans"} ·{" "}
              {agentMembers.length}{" "}
              {agentMembers.length === 1 ? "agent" : "agents"} ·{" "}
              {activeKeyCount} {activeKeyCount === 1 ? "key" : "keys"}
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

          {/* Humans */}
          <section className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                <User className="w-3.5 h-3.5" />
                <span>Humans ({members.length})</span>
              </div>
            </div>

            {isAdmin ? (
              <form onSubmit={handleInvite} className="space-y-2">
                <div className="flex items-center gap-2">
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="teammate@example.com"
                    className="flex-1 min-w-0 px-3.5 py-2 text-sm bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-full focus:outline-none focus:border-black dark:focus:border-white"
                  />
                  <select
                    value={role}
                    onChange={(e) =>
                      setRole(e.target.value === "admin" ? "admin" : "member")
                    }
                    aria-label="Role"
                    className="px-3 py-2 text-xs font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-full text-neutral-700 dark:text-neutral-300 focus:outline-none focus:border-black dark:focus:border-white cursor-pointer"
                  >
                    <option value="member" className="bg-white dark:bg-[#111111]">
                      collaborator
                    </option>
                    <option value="admin" className="bg-white dark:bg-[#111111]">
                      admin
                    </option>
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
                          {!isYou && (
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
                              <button
                                type="button"
                                disabled={rowBusy || busy}
                                onClick={() => void handleRoleToggle(m)}
                                className="text-xs text-neutral-400 hover:text-black dark:text-neutral-500 dark:hover:text-white disabled:opacity-40 cursor-pointer"
                              >
                                {m.role === "admin" ? "Demote" : "Make admin"}
                              </button>
                              <button
                                type="button"
                                disabled={rowBusy || busy}
                                onClick={() => void handleRemove(m)}
                                className="text-xs text-neutral-400 hover:text-red-600 dark:text-neutral-500 dark:hover:text-red-400 disabled:opacity-40 cursor-pointer"
                              >
                                Remove
                              </button>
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
                      onRevoke={onRevokeToken ? handleRevokeToken : undefined}
                    />
                  </div>
                );
              })}
            </div>
          </section>

          {/* Agents */}
          <section className="space-y-2.5 pt-2 border-t border-neutral-100 dark:border-neutral-800/80">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-mono uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
                <Bot className="w-3.5 h-3.5" />
                <span>Agents ({agentMembers.length})</span>
              </div>
              {isAdmin && onConnectAgent && (
                <button
                  type="button"
                  onClick={onConnectAgent}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs border border-neutral-200 dark:border-neutral-800 text-neutral-700 dark:text-neutral-200 hover:border-black dark:hover:border-white transition-colors cursor-pointer"
                >
                  <Plus className="w-3 h-3" />
                  <span>Connect agent</span>
                </button>
              )}
            </div>

            {agentMembers.length === 0 ? (
              <p className="text-xs text-neutral-400 dark:text-neutral-500 py-1">
                No agents connected to this project yet.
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
                              {busyAgent === agent.handle ? "Saving…" : "Save"}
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
                            <ActivityMeta activity={activity} extra={vaultLabel} />
                          </div>

                          {isAdmin && (onUpdateAgent || onRemoveAgent) && (
                            <div className="flex items-center gap-2 shrink-0 pt-0.5">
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

                      {tokens.length > 0 ? (
                        <KeyList
                          tokens={tokens}
                          projectId={projectId}
                          viewerEmail={normalizedViewer}
                          isAdmin={isAdmin}
                          busyKeyId={busyKeyId}
                          onRevoke={onRevokeToken ? handleRevokeToken : undefined}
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

          {/* Other project keys not tied to a listed human/agent */}
          {otherTokens.length > 0 && (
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
                onRevoke={onRevokeToken ? handleRevokeToken : undefined}
              />
            </section>
          )}
        </div>
      </div>
    </div>
  );
};
