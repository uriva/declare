import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Pencil, RefreshCw, Trash2 } from "lucide-react";
import type {
  AgentMember,
  OAuthTokenAuthMethod,
  VaultAccessLog,
  VaultSecret,
} from "../types";
import { api } from "../api";
import {
  formatFullTimestamp,
  formatTimestamp,
  formatUserHandle,
} from "../lib/format";
import {
  OAUTH_PROVIDER_PRESETS,
  getOAuthProviderPreset,
  parseOAuthScopes,
} from "../lib/oauthProviders";
import {
  appendSuggestedHost,
  inferVaultHostSuggestion,
  isLikelyWebhookSecretName,
  parseVaultHosts,
} from "../lib/vaultHosts";
import {
  filterVaultAccessLogs,
  formatVaultAccessErrorCode,
} from "../lib/vaultLogs";
import { ToolbarSearchInput } from "./ToolbarSearchInput";

type VaultSubTab = "secrets" | "logs";
type VaultAddMode = "secret" | "oauth";

interface VaultTabProps {
  projectId: string;
  projectSlug?: string;
  secrets: VaultSecret[];
  agentMembers?: AgentMember[];
  isKilled: boolean;
  onAdd: (input: {
    name: string;
    value: string;
    hosts: string[];
    allowedAgents?: string[] | null;
  }) => Promise<void>;
  onUpdateHosts: (
    secretId: string,
    hosts: string[],
    allowedAgents?: string[] | null,
  ) => Promise<void>;
  onDelete: (secretId: string) => Promise<void>;
  onStartOAuth?: (input: Parameters<typeof api.startOAuth>[1]) => Promise<void>;
  onRefreshOAuth?: (secretId: string) => Promise<void>;
}

const normalizeHandleChip = (raw: string): string =>
  raw
    .trim()
    .toLowerCase()
    .replace(/^@+/, "")
    .replace(/[^a-z0-9_-]+/g, "")
    .slice(0, 32);

interface AgentAccessPickerProps {
  value: string[] | null;
  onChange: (next: string[] | null) => void;
  knownHandles: string[];
  disabled?: boolean;
}

const AgentAccessPicker = ({
  value,
  onChange,
  knownHandles,
  disabled = false,
}: AgentAccessPickerProps) => {
  const [expanded, setExpanded] = useState(value !== null);
  const [customHandle, setCustomHandle] = useState("");

  useEffect(() => {
    if (value !== null) setExpanded(true);
  }, [value]);

  const allHandles = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const h of [...knownHandles, ...(value ?? [])]) {
      const clean = normalizeHandleChip(h);
      if (!clean || seen.has(clean)) continue;
      seen.add(clean);
      out.push(clean);
    }
    return out;
  }, [knownHandles, value]);

  if (!expanded && value === null && allHandles.length === 0) {
    return (
      <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400">
        <span>Access: All agents</span>
        <button
          type="button"
          disabled={disabled}
          onClick={() => setExpanded(true)}
          className="text-neutral-500 hover:text-black dark:hover:text-white underline underline-offset-2 cursor-pointer disabled:opacity-40"
        >
          Restrict
        </button>
      </div>
    );
  }

  const toggleHandle = (handle: string) => {
    if (disabled) return;
    if (value === null) {
      onChange([handle]);
      return;
    }
    if (value.includes(handle)) {
      onChange(value.filter((h) => h !== handle));
    } else {
      onChange([...value, handle]);
    }
  };

  const addCustomHandle = () => {
    const clean = normalizeHandleChip(customHandle);
    if (!clean) return;
    if (value === null) {
      onChange([clean]);
    } else if (!value.includes(clean)) {
      onChange([...value, clean]);
    }
    setCustomHandle("");
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center flex-wrap gap-1.5 text-xs">
        <span className="text-neutral-500 dark:text-neutral-400">Agents:</span>
        <button
          type="button"
          disabled={disabled}
          onClick={() => onChange(null)}
          className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border transition-colors cursor-pointer disabled:opacity-40 ${
            value === null
              ? "bg-black text-white border-black dark:bg-white dark:text-[#0a0a0a] dark:border-white"
              : "border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-neutral-400 dark:hover:border-neutral-600"
          }`}
        >
          All agents
        </button>
        {allHandles.map((handle) => {
          const active = value !== null && value.includes(handle);
          return (
            <button
              key={handle}
              type="button"
              disabled={disabled}
              onClick={() => toggleHandle(handle)}
              className={`px-2.5 py-0.5 rounded-full text-[11px] font-mono border transition-colors cursor-pointer disabled:opacity-40 ${
                active
                  ? "bg-black text-white border-black dark:bg-white dark:text-[#0a0a0a] dark:border-white"
                  : "border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-neutral-400 dark:hover:border-neutral-600"
              }`}
            >
              @{handle}
            </button>
          );
        })}
        <div className="inline-flex items-center gap-1">
          <input
            type="text"
            value={customHandle}
            disabled={disabled}
            onChange={(e) => setCustomHandle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                addCustomHandle();
              }
            }}
            placeholder="+ @agent"
            aria-label="Restrict to agent handle"
            className="w-24 px-2 py-0.5 text-[11px] font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-full focus:outline-none focus:border-black dark:focus:border-white disabled:opacity-40"
          />
          {customHandle.trim() && (
            <button
              type="button"
              disabled={disabled}
              onClick={addCustomHandle}
              className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-neutral-100 dark:bg-neutral-800 text-neutral-800 dark:text-neutral-200 hover:bg-neutral-200 dark:hover:bg-neutral-700 cursor-pointer"
            >
              Add
            </button>
          )}
        </div>
      </div>
      {value !== null && value.length === 0 && (
        <p className="text-[11px] text-amber-600 dark:text-amber-400">
          No agents selected — no agent will be able to use this secret until you select at least one or switch back to All agents.
        </p>
      )}
    </div>
  );
};

const getStatusBadgeClasses = (status: number): string => {
  if (status >= 200 && status < 300) {
    return "bg-emerald-500/10 text-emerald-700 dark:bg-emerald-400/15 dark:text-emerald-300";
  }
  if (status >= 400 && status < 500) {
    return "bg-amber-500/15 text-amber-800 dark:bg-amber-400/15 dark:text-amber-300";
  }
  if (status >= 500) {
    return "bg-red-500/10 text-red-700 dark:bg-red-400/15 dark:text-red-300";
  }
  return "bg-neutral-100 text-neutral-700 dark:bg-[#1c1c1c] dark:text-neutral-300";
};

export const VaultTab = ({
  projectId,
  projectSlug,
  secrets,
  agentMembers = [],
  isKilled,
  onAdd,
  onUpdateHosts,
  onDelete,
  onStartOAuth,
  onRefreshOAuth,
}: VaultTabProps) => {
  const [subTab, setSubTab] = useState<VaultSubTab>("secrets");
  const [addMode, setAddMode] = useState<VaultAddMode>("secret");
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [hostsText, setHostsText] = useState("");
  const [allowedAgents, setAllowedAgents] = useState<string[] | null>(null);
  const [hostsManuallyEdited, setHostsManuallyEdited] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingHostsText, setEditingHostsText] = useState("");
  const [editingAllowedAgents, setEditingAllowedAgents] = useState<string[] | null>(null);
  const [savingHostsId, setSavingHostsId] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const knownAgentHandles = useMemo(
    () => agentMembers.map((a) => a.handle),
    [agentMembers],
  );

  // OAuth 2.0 connection form state
  const defaultPreset = OAUTH_PROVIDER_PRESETS[0];
  const [oauthProvider, setOauthProvider] = useState(defaultPreset.id);
  const [oauthName, setOauthName] = useState(defaultPreset.defaultSecretName);
  const [oauthClientId, setOauthClientId] = useState("");
  const [oauthClientSecret, setOauthClientSecret] = useState("");
  const [oauthScopesText, setOauthScopesText] = useState(
    defaultPreset.defaultScopes.join(" "),
  );
  const [oauthHostsText, setOauthHostsText] = useState(
    defaultPreset.defaultHosts.join(", "),
  );
  const [oauthAuthorizeUrl, setOauthAuthorizeUrl] = useState(
    defaultPreset.authorizeUrl,
  );
  const [oauthTokenUrl, setOauthTokenUrl] = useState(defaultPreset.tokenUrl);
  const [oauthUsePkce, setOauthUsePkce] = useState(defaultPreset.usePkce);
  const [oauthTokenAuthMethod, setOauthTokenAuthMethod] =
    useState<OAuthTokenAuthMethod>(defaultPreset.tokenAuthMethod);
  const [showOAuthAdvanced, setShowOAuthAdvanced] = useState(false);
  const [startingOAuth, setStartingOAuth] = useState(false);
  const [copiedCallback, setCopiedCallback] = useState(false);
  const formCardRef = useRef<HTMLDivElement | null>(null);

  const [logs, setLogs] = useState<VaultAccessLog[]>([]);
  const [logsLoaded, setLogsLoaded] = useState(false);
  const [logsError, setLogsError] = useState<string | null>(null);
  const [logQuery, setLogQuery] = useState("");
  const [onlyBlocked, setOnlyBlocked] = useState(false);
  const [expandedLogId, setExpandedLogId] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);
  const fetchSeqRef = useRef(0);

  useEffect(() => {
    fetchSeqRef.current += 1;
    setSubTab("secrets");
    setAddMode("secret");
    setHostsManuallyEdited(false);
    setLogs([]);
    setLogsLoaded(false);
    setLogsError(null);
    setLogQuery("");
    setOnlyBlocked(false);
    setExpandedLogId(null);
    setEditingId(null);
    setEditingHostsText("");
    setEditingAllowedAgents(null);
    setAllowedAgents(null);
    setEditError(null);
    setError(null);
  }, [projectId]);

  const fetchLogs = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    try {
      const res = await api.listVaultLogs(projectId);
      if (fetchSeqRef.current !== seq) return;
      setLogs(res.logs);
      setLogsLoaded(true);
      setLogsError(null);
      setNow(Date.now());
    } catch (err) {
      if (fetchSeqRef.current !== seq) return;
      setLogsLoaded(true);
      setLogsError(
        err instanceof Error ? err.message : "Failed to load vault access log",
      );
    }
  }, [projectId]);

  useEffect(() => {
    if (subTab !== "logs") return;
    void fetchLogs();

    const pollTimer = setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void fetchLogs();
    }, 5000);

    const clockTimer = setInterval(() => {
      setNow(Date.now());
    }, 30_000);

    const onFocusOrVisible = () => {
      if (document.visibilityState === "visible") {
        void fetchLogs();
      }
    };

    window.addEventListener("focus", onFocusOrVisible);
    document.addEventListener("visibilitychange", onFocusOrVisible);

    return () => {
      clearInterval(pollTimer);
      clearInterval(clockTimer);
      window.removeEventListener("focus", onFocusOrVisible);
      document.removeEventListener("visibilitychange", onFocusOrVisible);
    };
  }, [subTab, fetchLogs]);

  const blockedCount = useMemo(
    () => logs.filter((l) => l.action === "vault.proxy_blocked").length,
    [logs],
  );

  useEffect(() => {
    if (blockedCount === 0 && onlyBlocked) {
      setOnlyBlocked(false);
    }
  }, [blockedCount, onlyBlocked]);

  const filteredLogs = useMemo(
    () => filterVaultAccessLogs(logs, { query: logQuery, onlyBlocked }),
    [logs, logQuery, onlyBlocked],
  );

  const hostSuggestion = useMemo(
    () =>
      inferVaultHostSuggestion({
        name,
        value,
        existingSecrets: secrets,
      }),
    [name, value, secrets],
  );
  const currentHostsLower = useMemo(
    () => new Set(parseVaultHosts(hostsText).map((h) => h.toLowerCase())),
    [hostsText],
  );

  useEffect(() => {
    if (hostsManuallyEdited) return;
    setHostsText(hostSuggestion ? hostSuggestion.hosts.join(", ") : "");
  }, [hostSuggestion, hostsManuallyEdited]);

  const parsedCurrentHosts = useMemo(
    () => parseVaultHosts(hostsText),
    [hostsText],
  );
  const showEmptyHostsWarning =
    Boolean(name.trim()) &&
    Boolean(value.trim()) &&
    parsedCurrentHosts.length === 0 &&
    !isLikelyWebhookSecretName(name);

  const editingSecret = useMemo(
    () => secrets.find((s) => s.id === editingId) ?? null,
    [secrets, editingId],
  );
  const editHostSuggestion = useMemo(
    () =>
      editingSecret
        ? inferVaultHostSuggestion({
            name: editingSecret.name,
            existingSecrets: secrets.filter((s) => s.id !== editingSecret.id),
          })
        : null,
    [editingSecret, secrets],
  );
  const editingHostsLower = useMemo(
    () =>
      new Set(parseVaultHosts(editingHostsText).map((h) => h.toLowerCase())),
    [editingHostsText],
  );

  const handleSubmit = async () => {
    if (!name.trim() || !value.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const hosts = parseVaultHosts(hostsText);
      await onAdd({
        name: name.trim(),
        value: value.trim(),
        hosts,
        ...(allowedAgents !== null ? { allowedAgents } : {}),
      });
      setName("");
      setValue("");
      setHostsText("");
      setAllowedAgents(null);
      setHostsManuallyEdited(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save secret");
    } finally {
      setSaving(false);
    }
  };

  const selectOAuthPreset = (presetId: string) => {
    const prevPreset = getOAuthProviderPreset(oauthProvider);
    const nextPreset = getOAuthProviderPreset(presetId);
    if (!nextPreset) return;
    setOauthProvider(nextPreset.id);
    if (!oauthName.trim() || oauthName === prevPreset?.defaultSecretName) {
      setOauthName(nextPreset.defaultSecretName);
    }
    setOauthAuthorizeUrl(nextPreset.authorizeUrl);
    setOauthTokenUrl(nextPreset.tokenUrl);
    setOauthScopesText(nextPreset.defaultScopes.join(" "));
    setOauthHostsText(nextPreset.defaultHosts.join(", "));
    setOauthUsePkce(nextPreset.usePkce);
    setOauthTokenAuthMethod(nextPreset.tokenAuthMethod);
    if (nextPreset.id === "custom") setShowOAuthAdvanced(true);
    setError(null);
  };

  const startReconnectOAuth = (sec: VaultSecret) => {
    if (!sec.oauth) return;
    setAddMode("oauth");
    setOauthProvider(sec.oauth.provider || "custom");
    setOauthName(sec.name);
    setOauthClientId(sec.oauth.clientId);
    setOauthClientSecret("");
    setOauthScopesText(sec.oauth.scopes.join(" "));
    setOauthHostsText(sec.hosts.join(", "));
    setOauthAuthorizeUrl(sec.oauth.authorizeUrl);
    setOauthTokenUrl(sec.oauth.tokenUrl);
    setOauthUsePkce(sec.oauth.usePkce);
    setOauthTokenAuthMethod(sec.oauth.tokenAuthMethod);
    if (!sec.oauth.provider || sec.oauth.provider === "custom") {
      setShowOAuthAdvanced(true);
    }
    setError(null);
    formCardRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  };

  const handleStartOAuth = async () => {
    if (!onStartOAuth || startingOAuth) return;
    if (!oauthName.trim() || !oauthClientId.trim()) return;
    setStartingOAuth(true);
    setError(null);
    try {
      const preset = getOAuthProviderPreset(oauthProvider);
      await onStartOAuth({
        name: oauthName.trim(),
        provider: oauthProvider,
        authorizeUrl: oauthAuthorizeUrl.trim() || undefined,
        tokenUrl: oauthTokenUrl.trim() || undefined,
        clientId: oauthClientId.trim(),
        clientSecret: oauthClientSecret.trim() || undefined,
        scopes: parseOAuthScopes(oauthScopesText),
        hosts: parseVaultHosts(oauthHostsText),
        usePkce: oauthUsePkce,
        tokenAuthMethod: oauthTokenAuthMethod,
        extraAuthParams: preset?.extraAuthParams,
        returnPath: projectSlug ? `/projects/${projectSlug}/vault` : undefined,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to start OAuth flow",
      );
      setStartingOAuth(false);
    }
  };

  const handleRefreshOAuth = async (secretId: string) => {
    if (!onRefreshOAuth || refreshingId) return;
    setRefreshingId(secretId);
    try {
      await onRefreshOAuth(secretId);
    } finally {
      setRefreshingId(null);
    }
  };

  const oauthCallbackUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/oauth/callback`
      : "/oauth/callback";

  const handleFieldKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter") {
      e.preventDefault();
      void handleSubmit();
    }
  };

  const handleDelete = async (id: string) => {
    setDeletingId(id);
    try {
      await onDelete(id);
      if (editingId === id) {
        setEditingId(null);
        setEditingHostsText("");
        setEditError(null);
      }
    } finally {
      setDeletingId(null);
    }
  };

  const startEditingHosts = (sec: VaultSecret) => {
    setEditingId(sec.id);
    setEditingHostsText(sec.hosts.join(", "));
    setEditingAllowedAgents(
      sec.allowedAgents != null ? [...sec.allowedAgents] : null,
    );
    setEditError(null);
  };

  const cancelEditingHosts = () => {
    setEditingId(null);
    setEditingHostsText("");
    setEditingAllowedAgents(null);
    setEditError(null);
  };

  const handleSaveHosts = async (sec: VaultSecret) => {
    if (savingHostsId) return;
    setSavingHostsId(sec.id);
    setEditError(null);
    try {
      const hosts = parseVaultHosts(editingHostsText);
      await onUpdateHosts(sec.id, hosts, editingAllowedAgents);
      setEditingId(null);
      setEditingHostsText("");
      setEditingAllowedAgents(null);
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : "Failed to update secret settings",
      );
    } finally {
      setSavingHostsId(null);
    }
  };

  const isLogFiltered = Boolean(logQuery.trim()) || onlyBlocked;

  return (
    <div className="flex flex-col h-full min-w-0 overflow-x-hidden">
      <div className="border-b border-neutral-100 dark:border-neutral-800/80 shrink-0">
        <div className="max-w-3xl mx-auto px-3.5 sm:px-6 min-h-[52px] py-2.5 flex items-center justify-between gap-2 sm:gap-4 flex-wrap">
          <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-neutral-100 dark:bg-[#161616] shrink-0">
            <button
              type="button"
              onClick={() => setSubTab("secrets")}
              className={`px-3 py-1 text-xs font-medium rounded-full transition-colors cursor-pointer ${
                subTab === "secrets"
                  ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                  : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
              }`}
            >
              Secrets
            </button>
            <button
              type="button"
              onClick={() => setSubTab("logs")}
              className={`px-3 py-1 text-xs font-medium rounded-full transition-colors cursor-pointer ${
                subTab === "logs"
                  ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                  : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
              }`}
            >
              Access log
            </button>
          </div>

          {subTab === "logs" && (
            <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-1 justify-end">
              <ToolbarSearchInput
                value={logQuery}
                onChange={setLogQuery}
                placeholder="Search access log… (/)"
                ariaLabel="Search vault access log"
                className="flex-1 min-w-0 sm:flex-none"
              />
              {blockedCount > 0 && (
                <button
                  type="button"
                  onClick={() => setOnlyBlocked((prev) => !prev)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-full border transition-colors cursor-pointer shrink-0 ${
                    onlyBlocked
                      ? "bg-red-600 text-white border-red-600 dark:bg-red-500 dark:text-white dark:border-red-500"
                      : "border-neutral-200 dark:border-neutral-800 text-neutral-600 hover:text-black dark:text-neutral-300 dark:hover:text-white"
                  }`}
                >
                  <span>Blocked</span>
                  <span className="font-mono text-[11px] opacity-80">
                    {blockedCount}
                  </span>
                </button>
              )}
              <span className="text-xs font-mono text-neutral-400 dark:text-neutral-500 shrink-0">
                {isLogFiltered
                  ? `${filteredLogs.length} / ${logs.length}`
                  : `${logs.length} ${logs.length === 1 ? "call" : "calls"}`}
              </span>
            </div>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto overflow-x-hidden min-w-0">
        {subTab === "secrets" ? (
          <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-6 space-y-4">
            {!isKilled && (
              <div
                ref={formCardRef}
                role="group"
                aria-label={addMode === "oauth" ? "Connect OAuth 2.0" : "Add secret"}
                className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] space-y-3"
              >
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
                    {addMode === "oauth" ? "Connect OAuth 2.0" : "Add secret"}
                  </div>
                  {onStartOAuth && (
                    <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-neutral-100 dark:bg-[#161616]">
                      <button
                        type="button"
                        onClick={() => {
                          setAddMode("secret");
                          setError(null);
                        }}
                        className={`px-2.5 py-0.5 text-xs font-medium rounded-full transition-colors cursor-pointer ${
                          addMode === "secret"
                            ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                            : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                        }`}
                      >
                        Secret
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAddMode("oauth");
                          setError(null);
                        }}
                        className={`px-2.5 py-0.5 text-xs font-medium rounded-full transition-colors cursor-pointer ${
                          addMode === "oauth"
                            ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                            : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                        }`}
                      >
                        OAuth 2.0
                      </button>
                    </div>
                  )}
                </div>

                {addMode === "secret" ? (
                  <>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                      Post-quantum encrypted at rest (HKDF-SHA-256 + AES-256-GCM with
                      per-secret salt &amp; IV). Plaintext is never shown again; agents
                      see names and host scopes only.
                    </p>

                    <input
                      type="text"
                      name="vault_key_label"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      onKeyDown={handleFieldKeyDown}
                      placeholder="Name (e.g. GITHUB_TOKEN, POSTHOG_API_KEY)"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      data-1p-ignore="true"
                      data-lpignore="true"
                      data-bwignore="true"
                      data-form-type="other"
                      className="w-full px-3.5 py-2 text-sm font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white"
                    />

                    <input
                      type="text"
                      name="vault_token_payload"
                      value={value}
                      onChange={(e) => setValue(e.target.value)}
                      onKeyDown={handleFieldKeyDown}
                      placeholder="Secret value"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      data-1p-ignore="true"
                      data-lpignore="true"
                      data-bwignore="true"
                      data-form-type="other"
                      className="vault-secret-mask w-full px-3.5 py-2 text-sm font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white"
                    />

                    <input
                      type="text"
                      name="vault_allowed_hosts"
                      value={hostsText}
                      onChange={(e) => {
                        setHostsText(e.target.value);
                        setHostsManuallyEdited(true);
                      }}
                      onKeyDown={handleFieldKeyDown}
                      placeholder="Allowed hosts (e.g. api.github.com, *.x.com)"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      data-1p-ignore="true"
                      data-lpignore="true"
                      data-bwignore="true"
                      data-form-type="other"
                      className="w-full px-3.5 py-2 text-sm font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white"
                    />

                    {hostSuggestion && (
                      <div className="flex items-center flex-wrap gap-1.5 text-xs">
                        <span className="text-neutral-500 dark:text-neutral-400">
                          {hostsManuallyEdited
                            ? `Suggested for ${hostSuggestion.provider}`
                            : hostSuggestion.source === "sibling"
                              ? `Matched ${hostSuggestion.provider}`
                              : `Detected ${hostSuggestion.provider}`}{" "}
                          ·
                        </span>
                        {hostSuggestion.hosts.map((host) => {
                          const alreadyAdded = currentHostsLower.has(host.toLowerCase());
                          return (
                            <button
                              key={host}
                              type="button"
                              disabled={alreadyAdded}
                              onClick={() => {
                                setHostsManuallyEdited(true);
                                setHostsText((curr) => appendSuggestedHost(curr, host));
                              }}
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[11px] border transition-colors ${
                                alreadyAdded
                                  ? "border-neutral-200 dark:border-neutral-800 text-neutral-400 dark:text-neutral-500 cursor-default"
                                  : "border-neutral-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 hover:border-black hover:text-black dark:hover:border-white dark:hover:text-white cursor-pointer"
                              }`}
                            >
                              {alreadyAdded ? (
                                <>
                                  <Check className="w-3 h-3" />
                                  {host}
                                </>
                              ) : (
                                <>+ {host}</>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {showEmptyHostsWarning && (
                      <p className="text-xs text-amber-600 dark:text-amber-400">
                        No allowed hosts set — agents cannot call external APIs with this secret until hosts are added.
                      </p>
                    )}

                    <AgentAccessPicker
                      value={allowedAgents}
                      onChange={setAllowedAgents}
                      knownHandles={knownAgentHandles}
                      disabled={saving}
                    />

                    {error && (
                      <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
                    )}

                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => void handleSubmit()}
                        disabled={!name.trim() || !value.trim() || saving}
                        className="px-4 py-1.5 text-sm font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] disabled:opacity-30 cursor-pointer"
                      >
                        {saving ? "Saving…" : "Save secret"}
                      </button>
                    </div>
                  </>
                ) : (
                  <>
                    <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
                      Authorize once in your browser. Declare stores the access and
                      refresh tokens encrypted in Vault and refreshes expired tokens
                      automatically.
                    </p>

                    <div className="flex items-center flex-wrap gap-1.5">
                      {OAUTH_PROVIDER_PRESETS.map((preset) => (
                        <button
                          key={preset.id}
                          type="button"
                          onClick={() => selectOAuthPreset(preset.id)}
                          className={`px-2.5 py-1 rounded-full text-xs font-medium border transition-colors cursor-pointer ${
                            oauthProvider === preset.id
                              ? "bg-black text-white border-black dark:bg-white dark:text-[#0a0a0a] dark:border-white"
                              : "border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300 hover:border-neutral-400 dark:hover:border-neutral-600"
                          }`}
                        >
                          {preset.label}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-neutral-50 dark:bg-[#161616] border border-neutral-200/80 dark:border-neutral-800 text-xs font-mono">
                      <span className="truncate text-neutral-600 dark:text-neutral-300">
                        Callback URL: {oauthCallbackUrl}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          if (navigator.clipboard?.writeText) {
                            void navigator.clipboard.writeText(oauthCallbackUrl);
                          }
                          setCopiedCallback(true);
                          setTimeout(() => setCopiedCallback(false), 1500);
                        }}
                        className="inline-flex items-center gap-1 text-neutral-500 hover:text-black dark:hover:text-white shrink-0 cursor-pointer"
                      >
                        {copiedCallback ? (
                          <>
                            <Check className="w-3.5 h-3.5" />
                            Copied
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            Copy
                          </>
                        )}
                      </button>
                    </div>

                    <input
                      type="text"
                      name="vault_oauth_name"
                      value={oauthName}
                      onChange={(e) => setOauthName(e.target.value)}
                      placeholder="Secret name (e.g. X_OAUTH)"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      className="w-full px-3.5 py-2 text-sm font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white"
                    />

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        name="vault_oauth_client_id"
                        value={oauthClientId}
                        onChange={(e) => setOauthClientId(e.target.value)}
                        placeholder="OAuth Client ID"
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        className="w-full px-3.5 py-2 text-sm font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white"
                      />
                      <input
                        type="text"
                        name="vault_oauth_client_secret"
                        value={oauthClientSecret}
                        onChange={(e) => setOauthClientSecret(e.target.value)}
                        placeholder="Client Secret (optional for PKCE)"
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        data-1p-ignore="true"
                        data-lpignore="true"
                        data-bwignore="true"
                        data-form-type="other"
                        className="vault-secret-mask w-full px-3.5 py-2 text-sm font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white"
                      />
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <input
                        type="text"
                        name="vault_oauth_hosts"
                        value={oauthHostsText}
                        onChange={(e) => setOauthHostsText(e.target.value)}
                        placeholder="Allowed hosts (e.g. ads-api.x.com, api.x.com)"
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        className="w-full px-3.5 py-2 text-sm font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white"
                      />
                      <input
                        type="text"
                        name="vault_oauth_scopes"
                        value={oauthScopesText}
                        onChange={(e) => setOauthScopesText(e.target.value)}
                        placeholder="Scopes (space separated)"
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        className="w-full px-3.5 py-2 text-sm font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white"
                      />
                    </div>

                    <div>
                      <button
                        type="button"
                        onClick={() => setShowOAuthAdvanced((prev) => !prev)}
                        className="text-xs text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer"
                      >
                        {showOAuthAdvanced ? "Hide endpoints & PKCE" : "Endpoints & PKCE"}
                      </button>
                    </div>

                    {showOAuthAdvanced && (
                      <div className="space-y-2.5 pt-0.5">
                        <input
                          type="text"
                          name="vault_oauth_authorize_url"
                          value={oauthAuthorizeUrl}
                          onChange={(e) => setOauthAuthorizeUrl(e.target.value)}
                          placeholder="Authorize URL (https://...)"
                          autoComplete="off"
                          autoCorrect="off"
                          autoCapitalize="off"
                          spellCheck={false}
                          className="w-full px-3.5 py-2 text-xs font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white"
                        />
                        <input
                          type="text"
                          name="vault_oauth_token_url"
                          value={oauthTokenUrl}
                          onChange={(e) => setOauthTokenUrl(e.target.value)}
                          placeholder="Token URL (https://...)"
                          autoComplete="off"
                          autoCorrect="off"
                          autoCapitalize="off"
                          spellCheck={false}
                          className="w-full px-3.5 py-2 text-xs font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white"
                        />
                        <label className="inline-flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-300 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={oauthUsePkce}
                            onChange={(e) => setOauthUsePkce(e.target.checked)}
                            className="rounded border-neutral-300 dark:border-neutral-700"
                          />
                          <span>Use PKCE (S256)</span>
                        </label>
                      </div>
                    )}

                    {error && (
                      <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
                    )}

                    <div className="flex justify-end pt-1">
                      <button
                        type="button"
                        onClick={() => void handleStartOAuth()}
                        disabled={
                          !oauthName.trim() ||
                          !oauthClientId.trim() ||
                          !oauthAuthorizeUrl.trim() ||
                          !oauthTokenUrl.trim() ||
                          startingOAuth
                        }
                        className="inline-flex items-center gap-1.5 px-4 py-1.5 text-sm font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] disabled:opacity-30 cursor-pointer"
                      >
                        <span>
                          {startingOAuth
                            ? "Redirecting…"
                            : `Connect ${getOAuthProviderPreset(oauthProvider)?.label ?? "OAuth"}`}
                        </span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            )}

            {secrets.length === 0 ? (
              <div className="text-center py-10 px-4 text-sm text-neutral-400 dark:text-neutral-500">
                Vault is empty. Claire will open a permission issue when she needs a
                token.
              </div>
            ) : (
              <div className="space-y-2.5">
                {secrets.map((sec) => {
                  const isEditing = editingId === sec.id;
                  const isSavingHosts = savingHostsId === sec.id;
                  return (
                    <div
                      key={sec.id}
                      className="px-4 py-3.5 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] space-y-2.5"
                    >
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex items-center gap-2.5 flex-wrap">
                            <span className="font-mono text-sm font-medium text-neutral-900 dark:text-neutral-100">
                              {sec.name}
                            </span>
                            {sec.kind === "oauth2" && (
                              <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-[#1c1c1c] text-neutral-600 dark:text-neutral-300">
                                OAuth{sec.oauth?.hasRefreshToken ? " · auto-refresh" : ""}
                              </span>
                            )}
                            {sec.allowedAgents != null && (
                              <span
                                data-secret-agents={sec.allowedAgents.join(",")}
                                className={`font-mono text-[11px] px-1.5 py-0.5 rounded ${
                                  sec.allowedAgents.length === 0
                                    ? "bg-amber-500/15 text-amber-700 dark:bg-amber-400/15 dark:text-amber-300"
                                    : "bg-neutral-100 dark:bg-[#1c1c1c] text-neutral-600 dark:text-neutral-300"
                                }`}
                              >
                                {sec.allowedAgents.length === 0
                                  ? "No agents"
                                  : `Only ${sec.allowedAgents.map((h) => `@${h}`).join(", ")}`}
                              </span>
                            )}
                            <span className="font-mono text-xs text-neutral-400 dark:text-neutral-500">
                              {sec.hint}
                            </span>
                            <span
                              title={`Added ${formatFullTimestamp(sec.createdAt)}`}
                              className="font-mono text-xs text-neutral-400 dark:text-neutral-500"
                            >
                              · {formatTimestamp(sec.createdAt)}
                            </span>
                          </div>
                          {!isEditing && (
                            <div className="font-mono text-xs text-neutral-400 dark:text-neutral-500 truncate">
                              {sec.hosts.length > 0
                                ? sec.hosts.join(", ")
                                : "No allowed hosts"}
                              {sec.allowedAgents == null && agentMembers.length > 1
                                ? " · All agents"
                                : ""}
                            </div>
                          )}
                          {sec.kind === "oauth2" && sec.oauth?.lastRefreshError && (
                            <div className="text-xs text-red-600 dark:text-red-400">
                              Refresh error: {sec.oauth.lastRefreshError}
                            </div>
                          )}
                        </div>

                        {!isKilled && (
                          <div className="flex items-center gap-1 shrink-0">
                            {sec.kind === "oauth2" && sec.oauth?.hasRefreshToken && onRefreshOAuth && (
                              <button
                                type="button"
                                onClick={() => void handleRefreshOAuth(sec.id)}
                                disabled={refreshingId === sec.id || deletingId === sec.id}
                                className="p-2 rounded-full text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 disabled:opacity-30 cursor-pointer"
                                title="Refresh OAuth token"
                                aria-label={`Refresh ${sec.name}`}
                              >
                                <RefreshCw
                                  className={`w-4 h-4 ${refreshingId === sec.id ? "animate-spin" : ""}`}
                                />
                              </button>
                            )}
                            {sec.kind === "oauth2" && onStartOAuth && (
                              <button
                                type="button"
                                onClick={() => startReconnectOAuth(sec)}
                                className="px-2.5 py-1 rounded-full text-xs font-medium text-neutral-600 hover:text-black dark:text-neutral-300 dark:hover:text-white cursor-pointer"
                              >
                                Reconnect
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                isEditing
                                  ? cancelEditingHosts()
                                  : startEditingHosts(sec)
                              }
                              disabled={isSavingHosts || deletingId === sec.id}
                              className="p-2 rounded-full text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 disabled:opacity-30 cursor-pointer"
                              title="Edit allowed hosts"
                              aria-label={`Edit allowed hosts for ${sec.name}`}
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDelete(sec.id)}
                              disabled={deletingId === sec.id || isSavingHosts}
                              className="p-2 rounded-full text-neutral-400 hover:text-red-600 dark:hover:text-red-400 disabled:opacity-30 cursor-pointer"
                              title="Remove secret"
                              aria-label={`Remove ${sec.name}`}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </div>
                        )}
                      </div>

                      {isEditing && !isKilled && (
                        <div className="space-y-2 pt-0.5">
                          <input
                            type="text"
                            name="vault_edit_allowed_hosts"
                            value={editingHostsText}
                            onChange={(e) => setEditingHostsText(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter") {
                                e.preventDefault();
                                void handleSaveHosts(sec);
                              } else if (e.key === "Escape") {
                                e.preventDefault();
                                cancelEditingHosts();
                              }
                            }}
                            placeholder="Allowed hosts (e.g. api.github.com, *.x.com)"
                            autoFocus
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="off"
                            spellCheck={false}
                            disabled={isSavingHosts}
                            className="w-full px-3 py-1.5 text-xs font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white disabled:opacity-50"
                          />
                          {editHostSuggestion && (
                            <div className="flex items-center flex-wrap gap-1.5 text-xs">
                              <span className="text-neutral-500 dark:text-neutral-400">
                                Suggested ·
                              </span>
                              {editHostSuggestion.hosts.map((host) => {
                                const alreadyAdded = editingHostsLower.has(
                                  host.toLowerCase(),
                                );
                                return (
                                  <button
                                    key={host}
                                    type="button"
                                    disabled={alreadyAdded}
                                    onClick={() =>
                                      setEditingHostsText((curr) =>
                                        appendSuggestedHost(curr, host),
                                      )
                                    }
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full font-mono text-[11px] border transition-colors ${
                                      alreadyAdded
                                        ? "border-neutral-200 dark:border-neutral-800 text-neutral-400 dark:text-neutral-500 cursor-default"
                                        : "border-neutral-300 dark:border-neutral-700 text-neutral-800 dark:text-neutral-200 hover:border-black hover:text-black dark:hover:border-white dark:hover:text-white cursor-pointer"
                                    }`}
                                  >
                                    {alreadyAdded ? (
                                      <>
                                        <Check className="w-3 h-3" />
                                        {host}
                                      </>
                                    ) : (
                                      <>+ {host}</>
                                    )}
                                  </button>
                                );
                              })}
                            </div>
                          )}
                          <AgentAccessPicker
                            value={editingAllowedAgents}
                            onChange={setEditingAllowedAgents}
                            knownHandles={knownAgentHandles}
                            disabled={isSavingHosts}
                          />
                          {editError && (
                            <p className="text-xs text-red-600 dark:text-red-400">
                              {editError}
                            </p>
                          )}
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={cancelEditingHosts}
                              disabled={isSavingHosts}
                              className="px-3 py-1 text-xs font-medium rounded-full text-neutral-500 hover:text-neutral-900 dark:hover:text-neutral-100 disabled:opacity-30 cursor-pointer"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSaveHosts(sec)}
                              disabled={isSavingHosts}
                              className="px-3.5 py-1 text-xs font-medium rounded-full bg-black text-white dark:bg-white dark:text-[#0a0a0a] disabled:opacity-30 cursor-pointer"
                            >
                              {isSavingHosts ? "Saving…" : "Save"}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : !logsLoaded ? (
          <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-12 text-center text-sm text-neutral-400 dark:text-neutral-500">
            Loading vault access log…
          </div>
        ) : logsError && logs.length === 0 ? (
          <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-12 text-center space-y-3">
            <p className="text-sm text-red-600 dark:text-red-400">{logsError}</p>
            <button
              type="button"
              onClick={() => void fetchLogs()}
              className="px-3.5 py-1.5 text-xs font-medium rounded-full border border-neutral-200 dark:border-neutral-800 text-neutral-700 hover:text-black dark:text-neutral-300 dark:hover:text-white cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : logs.length === 0 ? (
          <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-12 text-center text-sm text-neutral-400 dark:text-neutral-500">
            No vault proxy calls yet. Requests made via{" "}
            <code className="font-mono text-xs">dcl vault proxy</code> appear here
            instead of the main log.
          </div>
        ) : filteredLogs.length === 0 ? (
          <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-12 text-center text-sm text-neutral-400 dark:text-neutral-500">
            No matching vault access logs.
          </div>
        ) : (
          <div className="max-w-3xl mx-auto min-w-0 divide-y divide-neutral-100 dark:divide-neutral-800/70">
            {filteredLogs.map((log) => {
              const isOpen = expandedLogId === log.id;
              const isBlocked = log.action === "vault.proxy_blocked";
              const errorLabel = isBlocked
                ? formatVaultAccessErrorCode(log.errorCode)
                : null;

              return (
                <button
                  key={log.id}
                  type="button"
                  onClick={() => setExpandedLogId(isOpen ? null : log.id)}
                  className={`block w-full min-w-0 max-w-full text-left py-3.5 transition-colors cursor-pointer ${
                    isBlocked
                      ? "pl-3 sm:pl-[22px] pr-3.5 sm:pr-6 border-l-2 border-red-400 dark:border-red-500/70 bg-red-50/40 hover:bg-red-50/70 dark:bg-red-500/[0.05] dark:hover:bg-red-500/[0.09]"
                      : "px-3.5 sm:px-6 hover:bg-neutral-50 dark:hover:bg-[#141414]"
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-mono mb-1 min-w-0">
                    <div className="flex items-center gap-2 min-w-0 flex-wrap">
                      <span
                        title={formatFullTimestamp(log.timestamp)}
                        className="text-neutral-400 dark:text-neutral-500 shrink-0"
                      >
                        {formatTimestamp(log.timestamp, now, { seconds: true })}
                      </span>
                      <span
                        title={log.actor}
                        className={`px-2 py-0.5 rounded-full text-xs max-w-full truncate ${
                          log.actor === "claire"
                            ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                            : "bg-neutral-100 text-neutral-700 dark:bg-[#1c1c1c] dark:text-neutral-300"
                        }`}
                      >
                        {formatUserHandle(log.actor)}
                      </span>
                    </div>

                    {isBlocked ? (
                      <span className="px-2 py-0.5 rounded-full text-[11px] font-mono bg-red-500/10 text-red-700 dark:bg-red-400/15 dark:text-red-300 shrink-0">
                        blocked
                      </span>
                    ) : log.status != null ? (
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-mono shrink-0 ${getStatusBadgeClasses(log.status)}`}
                      >
                        {log.status}
                      </span>
                    ) : null}
                  </div>

                  <div className="flex items-baseline justify-between gap-2 flex-wrap min-w-0">
                    {log.method && log.host ? (
                      <span className="font-mono text-sm text-neutral-900 dark:text-neutral-100 [overflow-wrap:anywhere]">
                        <span className="font-medium">{log.method}</span>{" "}
                        {log.host}
                        {log.path ?? ""}
                      </span>
                    ) : (
                      <span className="text-sm text-neutral-800 dark:text-neutral-200 leading-relaxed [overflow-wrap:anywhere]">
                        {log.summary}
                      </span>
                    )}

                    {log.secretsUsed.length > 0 && (
                      <div className="flex items-center gap-1 flex-wrap">
                        {log.secretsUsed.map((secretName) => (
                          <span
                            key={secretName}
                            className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-[#1c1c1c] text-neutral-600 dark:text-neutral-300"
                          >
                            {secretName}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>

                  {errorLabel && (
                    <p className="mt-1 text-xs text-red-600 dark:text-red-400">
                      {errorLabel}
                    </p>
                  )}

                  {isOpen && (
                    <pre className="mt-2 p-3 rounded-xl bg-neutral-50 dark:bg-[#141414] border border-neutral-200 dark:border-neutral-800 text-xs font-mono text-neutral-600 dark:text-neutral-400 max-w-full overflow-x-auto">
                      {JSON.stringify(
                        {
                          id: log.id,
                          action: log.action,
                          method: log.method,
                          host: log.host,
                          path: log.path,
                          status: log.status,
                          secretsUsed: log.secretsUsed,
                          ...(log.metadata ?? {}),
                        },
                        null,
                        2,
                      )}
                    </pre>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
