import { useCallback, useEffect, useState } from "react";
import { Check, Clock, Copy, Lock, Plus, Terminal, Trash2, Webhook, X } from "lucide-react";
import { api } from "../api";
import type {
  AgentWatcher,
  ApiTokenInfo,
  ApiTokenScope,
  Project,
  ProjectLock,
  ProjectMemberRole,
  ProjectSchedule,
  ProjectWebhook,
} from "../types";

interface ConnectAgentModalProps {
  project: Project;
  viewerRole?: ProjectMemberRole;
  locks: ProjectLock[];
  connectedWatchers: AgentWatcher[];
  webhooks: ProjectWebhook[];
  schedules: ProjectSchedule[];
  onClose: () => void;
  onChanged: () => void;
}

export const ConnectAgentModal = ({
  project,
  viewerRole = "admin",
  locks,
  connectedWatchers,
  webhooks,
  schedules,
  onClose,
  onChanged,
}: ConnectAgentModalProps) => {
  const [tokens, setTokens] = useState<ApiTokenInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [tokenName, setTokenName] = useState("");
  const [tokenScope, setTokenScope] = useState<ApiTokenScope>(
    viewerRole === "member" ? "human" : "agent",
  );
  const [creating, setCreating] = useState(false);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [newTokenScope, setNewTokenScope] = useState<ApiTokenScope>(
    viewerRole === "member" ? "human" : "agent",
  );
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [installOs, setInstallOs] = useState<"unix" | "windows">(() => {
    if (typeof navigator !== "undefined") {
      const ua = `${navigator.platform ?? ""} ${navigator.userAgent ?? ""}`;
      if (/win/i.test(ua)) return "windows";
    }
    return "unix";
  });

  const origin = typeof window !== "undefined" ? window.location.origin : "";

  const loadTokens = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listTokens(project.id);
      setTokens(res.tokens);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load tokens");
    } finally {
      setLoading(false);
    }
  }, [project.id]);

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

  const copyText = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    setCreating(true);
    setError(null);
    try {
      const res = await api.createToken({
        name:
          tokenName.trim() ||
          (tokenScope === "human" ? "Human API token" : "My machine CLI"),
        scope: tokenScope,
      });
      setNewToken(res.token);
      setNewTokenScope(res.info.scope);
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
    try {
      await api.releaseLock(project.id, scope);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not release lock");
    }
  };

  const handleDeleteWebhook = async (webhookId: string) => {
    try {
      await api.deleteWebhook(project.id, webhookId);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete webhook");
    }
  };

  const handleDeleteSchedule = async (scheduleId: string) => {
    try {
      await api.deleteSchedule(project.id, scheduleId);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete schedule");
    }
  };

  const activeScope = newToken ? newTokenScope : tokenScope;
  const installCmd =
    installOs === "windows"
      ? `irm ${origin}/install.ps1 | iex`
      : `curl -fsSL ${origin}/install.sh | sh`;
  const loginCmd = `dcl login --url ${origin} --token ${newToken ?? "<YOUR_TOKEN>"}`;
  const watchCmd = `dcl watch`;
  const humanDocsUrl = `${origin}/llms-human.txt`;
  const humanCurlCmd = `curl -s -H "Authorization: Bearer ${newToken ?? "<YOUR_TOKEN>"}" ${origin}/api/projects/${project.id}/state`;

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
        aria-label="Connect agent"
        className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#111111] border border-neutral-200 dark:border-neutral-800 shadow-2xl overflow-hidden max-h-[90vh] flex flex-col"
      >
        <div className="px-5 py-4 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-neutral-500" />
            <div>
              <h2 className="text-base font-medium tracking-tight">
                Connect agent &amp; API
              </h2>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">
                Create an Agent/CLI token for Claire or a Human API token to participate strictly as yourself.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="p-1.5 rounded-full text-neutral-400 hover:text-black dark:hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {/* Live connection status */}
          <div
            className={`rounded-xl border px-3.5 py-2.5 text-xs flex items-center justify-between gap-3 ${
              connectedWatchers.length > 0
                ? "border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/50 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-200"
                : "border-amber-200 dark:border-amber-900/60 bg-amber-50/60 dark:bg-amber-950/20 text-amber-900 dark:text-amber-200"
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  connectedWatchers.length > 0
                    ? "bg-emerald-500"
                    : "bg-amber-500"
                }`}
              />
              {connectedWatchers.length > 0 ? (
                <span className="truncate">
                  Connected:{" "}
                  <span className="font-mono">
                    {connectedWatchers.map((w) => w.label).join(", ")}
                  </span>
                </span>
              ) : (
                <span>
                  No agent is currently connected — events will queue until{" "}
                  <code className="font-mono">dcl watch</code> connects.
                </span>
              )}
            </div>
          </div>

          {error && (
            <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
          )}

          {/* Create API token */}
          <form onSubmit={handleCreate} className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-mono uppercase tracking-wider text-neutral-400">
                API Token
              </label>
              <div className="inline-flex items-center rounded-full border border-neutral-200 dark:border-neutral-800 p-0.5 text-[11px] font-mono">
                <button
                  type="button"
                  onClick={() => setTokenScope("agent")}
                  className={`px-2 py-0.5 rounded-full transition-colors cursor-pointer ${
                    tokenScope === "agent"
                      ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                      : "text-neutral-500 hover:text-black dark:hover:text-white"
                  }`}
                >
                  Agent / CLI
                </button>
                <button
                  type="button"
                  onClick={() => setTokenScope("human")}
                  className={`px-2 py-0.5 rounded-full transition-colors cursor-pointer ${
                    tokenScope === "human"
                      ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                      : "text-neutral-500 hover:text-black dark:hover:text-white"
                  }`}
                >
                  Human API
                </button>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={tokenName}
                onChange={(e) => setTokenName(e.target.value)}
                placeholder={
                  tokenScope === "human"
                    ? "e.g. Nitzan personal assistant"
                    : "e.g. ZenBook Antigravity"
                }
                className="flex-1 px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] outline-none focus:border-neutral-500"
              />
              <button
                type="submit"
                disabled={creating}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-40 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                {creating ? "Creating…" : "Create token"}
              </button>
            </div>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
              {tokenScope === "human"
                ? "Human API tokens act strictly under your email and cannot call agent, Vault, webhook, or admin endpoints."
                : "Agent / CLI tokens run dcl watch, webhooks, schedules, locks, and Vault proxy."}
            </p>
          </form>

          {newToken && (
            <div className="rounded-xl border border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/60 dark:bg-emerald-950/20 p-3.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-emerald-900 dark:text-emerald-200">
                  Copy your token now (shown once)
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
          )}

          {/* Quickstart commands */}
          {activeScope === "human" ? (
            <div className="space-y-2.5">
              <div className="text-xs font-mono uppercase tracking-wider text-neutral-400">
                Human API quickstart
              </div>
              <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0d0d0d] p-3 space-y-2 font-mono text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <code className="truncate text-neutral-800 dark:text-neutral-200">
                    {humanDocsUrl}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyText("human-docs", humanDocsUrl)}
                    className="p-1 text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer shrink-0"
                    title="Copy human API guide URL"
                  >
                    {copiedKey === "human-docs" ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <code className="truncate text-neutral-800 dark:text-neutral-200">
                    {humanCurlCmd}
                  </code>
                  <button
                    type="button"
                    onClick={() => void copyText("human-curl", humanCurlCmd)}
                    className="p-1 text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer shrink-0"
                    title="Copy sample curl request"
                  >
                    {copiedKey === "human-curl" ? (
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                  </button>
                </div>
              </div>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
                Point your script or personal AI at{" "}
                <a
                  href={`${origin}/llms-human.txt`}
                  target="_blank"
                  rel="noreferrer"
                  className="underline font-mono"
                >
                  /llms-human.txt
                </a>{" "}
                with this Bearer token. Mutations are attributed to you cleanly without waking Claire on your own issues unless you mention{" "}
                <code className="font-mono">@claire</code> or reassign.
              </p>
            </div>
          ) : (
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-mono uppercase tracking-wider text-neutral-400">
                Install CLI &amp; watch all projects
              </div>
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
            </div>
            <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/70 dark:bg-[#0d0d0d] p-3 space-y-2 font-mono text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <code className="truncate text-neutral-800 dark:text-neutral-200">
                  {installCmd}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText("install", installCmd)}
                  className="p-1 text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer shrink-0"
                  title="Copy install command"
                >
                  {copiedKey === "install" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <code className="truncate text-neutral-800 dark:text-neutral-200">
                  {loginCmd}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText("login", loginCmd)}
                  className="p-1 text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer shrink-0"
                  title="Copy login command"
                >
                  {copiedKey === "login" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
              <div className="flex items-center justify-between gap-2">
                <code className="truncate text-neutral-800 dark:text-neutral-200">
                  {watchCmd}
                </code>
                <button
                  type="button"
                  onClick={() => void copyText("watch", watchCmd)}
                  className="p-1 text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer shrink-0"
                  title="Copy watch command"
                >
                  {copiedKey === "watch" ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">
              {installOs === "windows" ? (
                <>
                  Run in PowerShell to install <code className="font-mono">dcl</code> and the <code className="font-mono">declare</code> skill (requires <a href="https://bun.sh" target="_blank" rel="noreferrer" className="underline">bun</a>: <code className="font-mono">irm bun.sh/install.ps1 | iex</code>).
                </>
              ) : (
                <>
                  Installs <code className="font-mono">dcl</code> and the <code className="font-mono">declare</code> skill (requires <a href="https://bun.sh" target="_blank" rel="noreferrer" className="underline">bun</a>).
                </>
              )}{" "}
              <code className="font-mono">dcl watch</code> connects to all your active projects automatically (pass <code className="font-mono">--project {project.id}</code> to watch only this one) and auto-detects whichever agent CLI you have installed (<code className="font-mono">agy</code>, <code className="font-mono">claude</code>, <code className="font-mono">codex</code>, <code className="font-mono">gemini</code>, <code className="font-mono">opencode</code>, or <code className="font-mono">t3</code>). Only one active agent may watch a project at a time (use <code className="font-mono">--takeover</code> to switch machines).
            </p>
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
                      <span className="font-mono text-neutral-400 truncate">
                        {wh.tokenPrefix}… · {wh.triggerCount} hits
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteWebhook(wh.id)}
                      aria-label={`Delete webhook ${wh.name}`}
                      className="p-1 text-neutral-400 hover:text-red-500 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Recurring schedules */}
          {schedules.length > 0 && (
            <div className="space-y-2">
              <div className="text-xs font-mono uppercase tracking-wider text-neutral-400">
                Recurring schedules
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
                        every {sch.intervalMinutes}m
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteSchedule(sch.id)}
                      aria-label={`Delete schedule ${sch.name}`}
                      className="p-1 text-neutral-400 hover:text-red-500 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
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
                    <button
                      type="button"
                      onClick={() => void handleReleaseLock(lock.scope)}
                      className="text-[11px] font-mono text-neutral-400 hover:text-red-500 cursor-pointer shrink-0"
                    >
                      Release
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Existing tokens */}
          <div className="space-y-2">
            <div className="text-xs font-mono uppercase tracking-wider text-neutral-400">
              Active tokens
            </div>
            {loading ? (
              <p className="text-xs text-neutral-400">Loading…</p>
            ) : tokens.length === 0 ? (
              <p className="text-xs text-neutral-400">No tokens yet.</p>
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
                        {t.scope === "human" ? "human" : "agent"}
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
        </div>
      </div>
    </div>
  );
};
