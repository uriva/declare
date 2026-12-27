import { useEffect, useMemo, useState } from "react";
import { Check, Copy, ExternalLink, KeyRound, ShieldCheck } from "lucide-react";
import type {
  Issue,
  IssueVaultHostUpdateRequest,
  IssueVaultOAuthRequest,
  IssueVaultRequest,
  IssueVaultSecretRequest,
  VaultSecret,
} from "../types";
import { api } from "../api";
import { parseOAuthScopes } from "../lib/oauthProviders";
import { inferVaultHostSuggestion, parseVaultHosts } from "../lib/vaultHosts";
import { isVaultRequestSatisfied } from "../lib/vaultRequests";

interface IssueVaultRequestCardProps {
  projectId: string;
  projectSlug: string;
  issueNumber: number;
  issueId: string;
  requests: IssueVaultRequest[];
  existingSecrets: VaultSecret[];
  isLatestActive: boolean;
  disabled?: boolean;
  onCompleted: (result: {
    message: string;
    updatedIssue?: Issue;
  }) => Promise<void> | void;
}

const copyToClipboard = async (text: string): Promise<void> => {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.style.position = "fixed";
  textarea.style.opacity = "0";
  document.body.appendChild(textarea);
  textarea.select();
  document.execCommand("copy");
  document.body.removeChild(textarea);
};

export const IssueVaultRequestCard = ({
  projectId,
  projectSlug,
  issueNumber,
  issueId,
  requests,
  existingSecrets,
  isLatestActive,
  disabled = false,
  onCompleted,
}: IssueVaultRequestCardProps) => {
  const secretReqs = useMemo(
    () =>
      requests.filter(
        (r): r is IssueVaultSecretRequest => r.kind === "secret",
      ),
    [requests],
  );
  const hostReqs = useMemo(
    () =>
      requests.filter(
        (r): r is IssueVaultHostUpdateRequest => r.kind === "hosts",
      ),
    [requests],
  );
  const oauthReqs = useMemo(
    () =>
      requests.filter(
        (r): r is IssueVaultOAuthRequest => r.kind === "oauth",
      ),
    [requests],
  );

  const [secretValues, setSecretValues] = useState<Record<string, string>>({});
  const [secretHosts, setSecretHosts] = useState<Record<string, string>>({});
  const [hostOverrideEdited, setHostOverrideEdited] = useState<
    Record<string, boolean>
  >({});
  const [editingSatisfied, setEditingSatisfied] = useState<
    Record<string, boolean>
  >({});
  const [selectedHostAdditions, setSelectedHostAdditions] = useState<
    Record<string, Record<string, boolean>>
  >({});

  const [oauthClientIds, setOauthClientIds] = useState<Record<string, string>>(
    {},
  );
  const [oauthClientSecrets, setOauthClientSecrets] = useState<
    Record<string, string>
  >({});
  const [oauthHosts, setOauthHosts] = useState<Record<string, string>>({});
  const [oauthScopes, setOauthScopes] = useState<Record<string, string>>({});
  const [copiedCallbackFor, setCopiedCallbackFor] = useState<string | null>(
    null,
  );
  const [savingBatch, setSavingBatch] = useState(false);
  const [connectingOAuth, setConnectingOAuth] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setSecretHosts((prev) => {
      const next = { ...prev };
      for (const req of secretReqs) {
        if (next[req.name] === undefined) {
          next[req.name] = req.hosts.join(", ");
        }
      }
      return next;
    });
    setSelectedHostAdditions((prev) => {
      const next = { ...prev };
      for (const req of hostReqs) {
        if (!next[req.secretName]) {
          const map: Record<string, boolean> = {};
          for (const h of req.addHosts) map[h] = true;
          next[req.secretName] = map;
        }
      }
      return next;
    });
    setOauthClientIds((prev) => {
      const next = { ...prev };
      for (const req of oauthReqs) {
        if (next[req.name] === undefined) {
          const existing = existingSecrets.find(
            (s) => s.name.toLowerCase() === req.name.toLowerCase(),
          );
          next[req.name] = req.clientId ?? existing?.oauth?.clientId ?? "";
        }
      }
      return next;
    });
    setOauthHosts((prev) => {
      const next = { ...prev };
      for (const req of oauthReqs) {
        if (next[req.name] === undefined) {
          next[req.name] = req.hosts.join(", ");
        }
      }
      return next;
    });
    setOauthScopes((prev) => {
      const next = { ...prev };
      for (const req of oauthReqs) {
        if (next[req.name] === undefined) {
          next[req.name] = req.scopes.join(" ");
        }
      }
      return next;
    });
  }, [secretReqs, hostReqs, oauthReqs, existingSecrets]);

  const callbackUrl =
    typeof window !== "undefined"
      ? `${window.location.origin}/oauth/callback`
      : "/oauth/callback";

  const pendingSecretsToSubmit = secretReqs.filter((req) => {
    const val = (secretValues[req.name] ?? "").trim();
    return val.length > 0;
  });

  const pendingHostUpdates = hostReqs.filter(
    (req) => !isVaultRequestSatisfied(req, existingSecrets),
  );

  const hasCheckedHostAdditions = pendingHostUpdates.some((req) =>
    req.addHosts.some((h) => selectedHostAdditions[req.secretName]?.[h] !== false),
  );

  const handleSaveBatch = async () => {
    if (savingBatch || disabled || !isLatestActive) return;
    if (pendingSecretsToSubmit.length === 0 && !hasCheckedHostAdditions) return;
    setSavingBatch(true);
    setError(null);
    try {
      const secretsPayload = pendingSecretsToSubmit.map((req) => ({
        name: req.name,
        value: (secretValues[req.name] ?? "").trim(),
        hosts: parseVaultHosts(
          secretHosts[req.name] ?? req.hosts.join(", "),
        ),
      }));

      const hostUpdatesPayload = pendingHostUpdates
        .map((req) => {
          const addHosts = req.addHosts.filter(
            (h) => selectedHostAdditions[req.secretName]?.[h] !== false,
          );
          return { secretName: req.secretName, addHosts };
        })
        .filter((u) => u.addHosts.length > 0);

      const res = await api.batchSecrets(projectId, {
        secrets: secretsPayload,
        hostUpdates: hostUpdatesPayload,
        issueId,
      });

      setSecretValues((prev) => {
        const next = { ...prev };
        for (const s of secretsPayload) delete next[s.name];
        return next;
      });
      setEditingSatisfied({});

      const count =
        res.secrets.length + res.updatedHostSecrets.length;
      await onCompleted({
        message: `Saved ${count} Vault ${count === 1 ? "update" : "updates"}`,
        updatedIssue: res.issue,
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to save Vault updates",
      );
    } finally {
      setSavingBatch(false);
    }
  };

  const handleStartOAuth = async (req: IssueVaultOAuthRequest) => {
    if (connectingOAuth || disabled || !isLatestActive) return;
    const clientId = (oauthClientIds[req.name] ?? "").trim();
    if (!clientId) {
      setError(`Enter the Client ID for ${req.label || req.name}`);
      return;
    }
    setConnectingOAuth(req.name);
    setError(null);
    try {
      const res = await api.startOAuth(projectId, {
        name: req.name,
        provider: req.provider,
        authorizeUrl: req.authorizeUrl,
        tokenUrl: req.tokenUrl,
        clientId,
        clientSecret: (oauthClientSecrets[req.name] ?? "").trim() || undefined,
        scopes: parseOAuthScopes(oauthScopes[req.name] ?? req.scopes),
        hosts: parseVaultHosts(oauthHosts[req.name] ?? req.hosts.join(", ")),
        usePkce: req.usePkce,
        tokenAuthMethod: req.tokenAuthMethod,
        extraAuthParams: req.extraAuthParams,
        issueId,
        returnPath: `/projects/${projectSlug}/issues/${issueNumber}`,
      });
      window.location.assign(res.authorizeUrl);
    } catch (err) {
      setConnectingOAuth(null);
      setError(
        err instanceof Error ? err.message : "Failed to start OAuth login",
      );
    }
  };

  const allSatisfied = requests.every((req) =>
    isVaultRequestSatisfied(req, existingSecrets),
  );

  return (
    <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0e0e0e] overflow-hidden">
      <div className="px-3.5 py-2.5 border-b border-neutral-200/80 dark:border-neutral-800 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs font-mono text-neutral-700 dark:text-neutral-200">
          <KeyRound className="w-3.5 h-3.5 text-neutral-500 dark:text-neutral-400" />
          <span>
            {oauthReqs.length > 0 && secretReqs.length === 0 && hostReqs.length === 0
              ? "OAuth connection"
              : hostReqs.length > 0 && secretReqs.length === 0 && oauthReqs.length === 0
                ? "Vault host approval"
                : "Vault setup"}
          </span>
        </div>
        {allSatisfied && (
          <span className="inline-flex items-center gap-1 text-xs font-mono text-emerald-600 dark:text-emerald-400">
            <Check className="w-3.5 h-3.5" />
            Ready
          </span>
        )}
      </div>

      <div className="p-3.5 space-y-3.5">
        {secretReqs.map((req) => {
          const existing = existingSecrets.find(
            (s) => s.name.toLowerCase() === req.name.toLowerCase(),
          );
          const satisfied = isVaultRequestSatisfied(req, existingSecrets);
          const showInputs =
            isLatestActive &&
            !disabled &&
            (!satisfied || Boolean(editingSatisfied[req.name]));
          const val = secretValues[req.name] ?? "";
          const currentHostsText = secretHosts[req.name] ?? req.hosts.join(", ");

          return (
            <div key={`sec-${req.name}`} className="space-y-2">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 min-w-0 flex-wrap">
                  <span className="font-mono text-xs font-medium text-neutral-900 dark:text-neutral-100">
                    {req.name}
                  </span>
                  {existing && (
                    <span className="font-mono text-[11px] text-neutral-400 dark:text-neutral-400">
                      {existing.hint}
                    </span>
                  )}
                  {req.optional && (
                    <span className="text-[11px] text-neutral-400 dark:text-neutral-400">
                      optional
                    </span>
                  )}
                </div>
                {satisfied && (
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                      <Check className="w-3 h-3" />
                      In Vault
                    </span>
                    {isLatestActive && !disabled && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditingSatisfied((prev) => ({
                            ...prev,
                            [req.name]: !prev[req.name],
                          }))
                        }
                        className="text-[11px] text-neutral-500 dark:text-neutral-300 hover:text-black dark:hover:text-white underline cursor-pointer"
                      >
                        {editingSatisfied[req.name] ? "Cancel" : "Update"}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {req.description && (
                <p className="text-xs text-neutral-500 dark:text-neutral-300">
                  {req.description}
                </p>
              )}

              {showInputs ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    type="text"
                    name={`issue_vault_val_${req.name}`}
                    value={val}
                    onChange={(e) => {
                      const nextVal = e.target.value;
                      setSecretValues((prev) => ({
                        ...prev,
                        [req.name]: nextVal,
                      }));
                      if (!hostOverrideEdited[req.name] && req.hosts.length === 0) {
                        const inferred = inferVaultHostSuggestion({
                          name: req.name,
                          value: nextVal,
                          existingSecrets,
                        });
                        if (inferred) {
                          setSecretHosts((prev) => ({
                            ...prev,
                            [req.name]: inferred.hosts.join(", "),
                          }));
                        }
                      }
                    }}
                    placeholder={`Paste ${req.name}`}
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    data-1p-ignore="true"
                    data-lpignore="true"
                    data-bwignore="true"
                    data-form-type="other"
                    className="vault-secret-mask w-full px-3 py-1.5 text-xs font-mono bg-transparent text-neutral-950 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-400 border border-neutral-200 dark:border-neutral-700 rounded-lg focus:outline-none focus:border-black dark:focus:border-white"
                  />
                  <input
                    type="text"
                    name={`issue_vault_hosts_${req.name}`}
                    value={currentHostsText}
                    onChange={(e) => {
                      setHostOverrideEdited((prev) => ({
                        ...prev,
                        [req.name]: true,
                      }));
                      setSecretHosts((prev) => ({
                        ...prev,
                        [req.name]: e.target.value,
                      }));
                    }}
                    placeholder="Allowed hosts (e.g. api.x.com, *.x.com)"
                    autoComplete="off"
                    autoCorrect="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    className="w-full px-3 py-1.5 text-xs font-mono bg-transparent text-neutral-950 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-400 border border-neutral-200 dark:border-neutral-700 rounded-lg focus:outline-none focus:border-black dark:focus:border-white"
                  />
                </div>
              ) : (
                existing &&
                existing.hosts.length > 0 && (
                  <div className="text-[11px] font-mono text-neutral-400 dark:text-neutral-400">
                    Allowed hosts: {existing.hosts.join(", ")}
                  </div>
                )
              )}
            </div>
          );
        })}

        {hostReqs.map((req) => {
          const existing = existingSecrets.find(
            (s) => s.name.toLowerCase() === req.secretName.toLowerCase(),
          );
          const satisfied = isVaultRequestSatisfied(req, existingSecrets);
          return (
            <div key={`hosts-${req.secretName}`} className="space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="w-3.5 h-3.5 text-neutral-500 dark:text-neutral-400 shrink-0" />
                  <span className="font-mono text-xs font-medium text-neutral-900 dark:text-neutral-100">
                    {req.secretName}
                  </span>
                </div>
                {satisfied && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                    <Check className="w-3 h-3" />
                    Allowed
                  </span>
                )}
              </div>

              {req.description && (
                <p className="text-xs text-neutral-500 dark:text-neutral-300">
                  {req.description}
                </p>
              )}

              <div className="flex items-center flex-wrap gap-1.5 text-[11px] font-mono">
                {existing?.hosts.map((h) => (
                  <span
                    key={`cur-${h}`}
                    className="px-2 py-0.5 rounded-full border border-neutral-200 dark:border-neutral-700 text-neutral-500 dark:text-neutral-300"
                  >
                    {h}
                  </span>
                ))}
                {req.addHosts.map((h) => {
                  const alreadyInExisting = existing?.hosts.some(
                    (eh) => eh.toLowerCase() === h.toLowerCase(),
                  );
                  if (alreadyInExisting) return null;
                  const checked =
                    selectedHostAdditions[req.secretName]?.[h] !== false;
                  return (
                    <button
                      key={`add-${h}`}
                      type="button"
                      disabled={!isLatestActive || disabled}
                      onClick={() =>
                        setSelectedHostAdditions((prev) => ({
                          ...prev,
                          [req.secretName]: {
                            ...(prev[req.secretName] ?? {}),
                            [h]: !checked,
                          },
                        }))
                      }
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border transition-colors cursor-pointer disabled:cursor-default ${
                        checked
                          ? "border-emerald-500/50 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                          : "border-neutral-200 dark:border-neutral-800 text-neutral-400 line-through"
                      }`}
                    >
                      + {h}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}

        {isLatestActive &&
          !disabled &&
          (pendingSecretsToSubmit.length > 0 || hasCheckedHostAdditions) && (
            <div className="flex justify-end pt-1">
              <button
                type="button"
                disabled={savingBatch}
                onClick={() => void handleSaveBatch()}
                className="px-3.5 py-1.5 rounded-full text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 dark:bg-white dark:text-[#0a0a0a] dark:hover:bg-neutral-200 disabled:opacity-40 cursor-pointer"
              >
                {savingBatch
                  ? "Saving…"
                  : pendingSecretsToSubmit.length > 0
                    ? "Save to Vault"
                    : "Approve hosts"}
              </button>
            </div>
          )}

        {oauthReqs.map((req) => {
          const existing = existingSecrets.find(
            (s) => s.name.toLowerCase() === req.name.toLowerCase(),
          );
          const satisfied = isVaultRequestSatisfied(req, existingSecrets);
          const showOAuthForm =
            isLatestActive &&
            !disabled &&
            (!satisfied || Boolean(editingSatisfied[req.name]));
          const label = req.label || req.name;
          const isConnecting = connectingOAuth === req.name;

          return (
            <div
              key={`oauth-${req.name}`}
              className="space-y-2.5 pt-1 first:pt-0"
            >
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-neutral-900 dark:text-neutral-100">
                    {label}
                  </span>
                  <span className="font-mono text-[11px] text-neutral-400 dark:text-neutral-400">
                    {req.name}
                  </span>
                </div>
                {satisfied && (
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                      <Check className="w-3 h-3" />
                      Connected
                    </span>
                    {isLatestActive && !disabled && (
                      <button
                        type="button"
                        onClick={() =>
                          setEditingSatisfied((prev) => ({
                            ...prev,
                            [req.name]: !prev[req.name],
                          }))
                        }
                        className="text-[11px] text-neutral-500 dark:text-neutral-300 hover:text-black dark:hover:text-white underline cursor-pointer"
                      >
                        {editingSatisfied[req.name] ? "Cancel" : "Reconnect"}
                      </button>
                    )}
                  </div>
                )}
              </div>

              {req.description && (
                <p className="text-xs text-neutral-500 dark:text-neutral-300">
                  {req.description}
                </p>
              )}

              {existing?.oauth?.lastRefreshError && (
                <p className="text-xs text-red-600 dark:text-red-400">
                  Refresh error: {existing.oauth.lastRefreshError}
                </p>
              )}

              {showOAuthForm && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-neutral-50 dark:bg-[#141414] border border-neutral-200/80 dark:border-neutral-800 text-[11px] font-mono">
                    <span className="truncate text-neutral-600 dark:text-neutral-300">
                      Callback URL: {callbackUrl}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        void copyToClipboard(callbackUrl);
                        setCopiedCallbackFor(req.name);
                        setTimeout(() => setCopiedCallbackFor(null), 1500);
                      }}
                      className="inline-flex items-center gap-1 text-neutral-500 dark:text-neutral-300 hover:text-black dark:hover:text-white shrink-0 cursor-pointer"
                    >
                      {copiedCallbackFor === req.name ? (
                        <>
                          <Check className="w-3 h-3" />
                          Copied
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          Copy
                        </>
                      )}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      name={`oauth_client_id_${req.name}`}
                      value={oauthClientIds[req.name] ?? ""}
                      onChange={(e) =>
                        setOauthClientIds((prev) => ({
                          ...prev,
                          [req.name]: e.target.value,
                        }))
                      }
                      placeholder="OAuth 2.0 Client ID"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      className="w-full px-3 py-1.5 text-xs font-mono bg-transparent text-neutral-950 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-400 border border-neutral-200 dark:border-neutral-700 rounded-lg focus:outline-none focus:border-black dark:focus:border-white"
                    />
                    <input
                      type="text"
                      name={`oauth_client_secret_${req.name}`}
                      value={oauthClientSecrets[req.name] ?? ""}
                      onChange={(e) =>
                        setOauthClientSecrets((prev) => ({
                          ...prev,
                          [req.name]: e.target.value,
                        }))
                      }
                      placeholder={
                        existing?.oauth?.hasClientSecret
                          ? "Client Secret (saved — leave blank to reuse)"
                          : req.requireClientSecret
                            ? "Client Secret"
                            : "Client Secret (optional)"
                      }
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      data-1p-ignore="true"
                      data-lpignore="true"
                      data-bwignore="true"
                      data-form-type="other"
                      className="vault-secret-mask w-full px-3 py-1.5 text-xs font-mono bg-transparent text-neutral-950 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-400 border border-neutral-200 dark:border-neutral-700 rounded-lg focus:outline-none focus:border-black dark:focus:border-white"
                    />
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      name={`oauth_hosts_${req.name}`}
                      value={oauthHosts[req.name] ?? ""}
                      onChange={(e) =>
                        setOauthHosts((prev) => ({
                          ...prev,
                          [req.name]: e.target.value,
                        }))
                      }
                      placeholder="Allowed hosts"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      className="w-full px-3 py-1.5 text-xs font-mono bg-transparent text-neutral-950 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-400 border border-neutral-200 dark:border-neutral-700 rounded-lg focus:outline-none focus:border-black dark:focus:border-white"
                    />
                    <input
                      type="text"
                      name={`oauth_scopes_${req.name}`}
                      value={oauthScopes[req.name] ?? ""}
                      onChange={(e) =>
                        setOauthScopes((prev) => ({
                          ...prev,
                          [req.name]: e.target.value,
                        }))
                      }
                      placeholder="Scopes (space separated)"
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      className="w-full px-3 py-1.5 text-xs font-mono bg-transparent text-neutral-950 dark:text-neutral-100 placeholder:text-neutral-400 dark:placeholder:text-neutral-400 border border-neutral-200 dark:border-neutral-700 rounded-lg focus:outline-none focus:border-black dark:focus:border-white"
                    />
                  </div>

                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={Boolean(connectingOAuth)}
                      onClick={() => void handleStartOAuth(req)}
                      className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-medium bg-neutral-950 text-white hover:bg-neutral-800 dark:bg-white dark:text-[#0a0a0a] dark:hover:bg-neutral-200 disabled:opacity-40 cursor-pointer"
                    >
                      <span>{isConnecting ? "Redirecting…" : `Connect ${label}`}</span>
                      <ExternalLink className="w-3 h-3" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          );
        })}

        {error && (
          <p className="text-xs text-red-600 dark:text-red-400">{error}</p>
        )}
      </div>
    </div>
  );
};
