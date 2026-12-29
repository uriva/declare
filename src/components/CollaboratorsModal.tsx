import { useState } from "react";
import { X } from "lucide-react";
import { isProjectLimitError } from "../api";
import type { ProjectMember, ProjectMemberRole } from "../types";
import { formatUserHandle } from "../lib/format";

interface CollaboratorsModalProps {
  projectName: string;
  members: ProjectMember[];
  viewerEmail: string | null;
  viewerRole: ProjectMemberRole;
  coordinatorEmail?: string | null;
  onClose: () => void;
  onUpgradeRequired?: () => void;
  onInvite: (
    email: string,
    role: ProjectMemberRole,
  ) => Promise<{ emailSent: boolean; emailError?: string }>;
  onUpdateRole: (email: string, role: ProjectMemberRole) => Promise<void>;
  onUpdateCoordinator?: (email: string) => Promise<void>;
  onRemove: (email: string) => Promise<void>;
}

export const CollaboratorsModal = ({
  projectName,
  members,
  viewerEmail,
  viewerRole,
  coordinatorEmail,
  onClose,
  onUpgradeRequired,
  onInvite,
  onUpdateRole,
  onUpdateCoordinator,
  onRemove,
}: CollaboratorsModalProps) => {
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<ProjectMemberRole>("member");
  const [busy, setBusy] = useState(false);
  const [busyEmail, setBusyEmail] = useState<string | null>(null);
  const [savingCoordinator, setSavingCoordinator] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const isAdmin = viewerRole === "admin";
  const admins = members.filter((m) => m.role === "admin");
  const adminCount = admins.length;
  const normalizedViewer = viewerEmail?.trim().toLowerCase() ?? "";
  const normalizedCoordinator = (() => {
    const explicit = coordinatorEmail?.trim().toLowerCase();
    if (explicit && admins.some((a) => a.email.toLowerCase() === explicit)) {
      return explicit;
    }
    return admins[0]?.email.toLowerCase() ?? "";
  })();

  const handleCoordinatorChange = async (nextEmail: string) => {
    if (!onUpdateCoordinator || savingCoordinator || nextEmail === normalizedCoordinator) {
      return;
    }
    setSavingCoordinator(true);
    setError(null);
    setNotice(null);
    try {
      await onUpdateCoordinator(nextEmail);
      setNotice(`Coordinator set to ${formatUserHandle(nextEmail)}'s agent.`);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not update coordinator",
      );
    } finally {
      setSavingCoordinator(false);
    }
  };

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

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 backdrop-blur-[2px] flex items-center justify-center p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 rounded-2xl w-full max-w-md overflow-hidden">
        <div className="px-5 py-4 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-base font-medium text-neutral-950 dark:text-white truncate">
              Collaborators
            </h2>
            <p className="text-xs font-mono text-neutral-400 dark:text-neutral-500 truncate">
              {projectName}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {isAdmin ? (
            <form onSubmit={handleInvite} className="space-y-2.5">
              <div className="flex items-center gap-2">
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="teammate@example.com"
                  autoFocus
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
              <p className="text-xs text-neutral-400 dark:text-neutral-500">
                Collaborators have full project access. Only admins can invite
                or remove people.
              </p>
            </form>
          ) : (
            <p className="text-xs text-neutral-400 dark:text-neutral-500">
              Only project admins can invite or remove collaborators.
            </p>
          )}

          {adminCount > 1 && onUpdateCoordinator && (
            <div className="space-y-1.5 pt-1 border-t border-neutral-100 dark:border-neutral-800/80">
              <div className="flex items-center justify-between gap-3 pt-2">
                <label
                  htmlFor="project-coordinator-select"
                  className="text-xs font-medium text-neutral-700 dark:text-neutral-200 shrink-0"
                >
                  Coordinator agent
                </label>
                {isAdmin ? (
                  <select
                    id="project-coordinator-select"
                    value={normalizedCoordinator}
                    disabled={savingCoordinator || busy || Boolean(busyEmail)}
                    onChange={(e) => void handleCoordinatorChange(e.target.value)}
                    className="min-w-0 max-w-[230px] px-3 py-1.5 text-xs font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-full text-neutral-800 dark:text-neutral-200 focus:outline-none focus:border-black dark:focus:border-white disabled:opacity-40 cursor-pointer"
                  >
                    {admins.map((a) => {
                      const isSelf = a.email.toLowerCase() === normalizedViewer;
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
                    {formatUserHandle(normalizedCoordinator)}&apos;s agent
                  </span>
                )}
              </div>
              <p className="text-[11px] text-neutral-400 dark:text-neutral-500">
                Only the chosen admin&apos;s agent can connect as Claire.
                Switching disconnects the current watcher.
              </p>
            </div>
          )}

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

          <div className="divide-y divide-neutral-100 dark:divide-neutral-800/80 border-t border-neutral-100 dark:border-neutral-800/80">
            {members.map((m) => {
              const isYou = m.email.toLowerCase() === normalizedViewer;
              const isSoleAdmin = m.role === "admin" && adminCount <= 1;
              const rowBusy = busyEmail === m.email;

              return (
                <div
                  key={m.email}
                  className="py-3 flex items-center justify-between gap-3"
                >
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
                      {adminCount > 1 &&
                        m.role === "admin" &&
                        m.email.toLowerCase() === normalizedCoordinator && (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-mono border border-emerald-200 dark:border-emerald-800/80 text-emerald-700 dark:text-emerald-400">
                            coordinator
                          </span>
                        )}
                    </div>
                    <div className="text-xs font-mono text-neutral-400 dark:text-neutral-500 truncate">
                      {m.email}
                    </div>
                  </div>

                  {isAdmin && (
                    <div className="flex items-center gap-2 shrink-0">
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
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
