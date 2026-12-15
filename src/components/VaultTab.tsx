import { useMemo, useState } from "react";
import { Check, Pencil, Trash2 } from "lucide-react";
import type { VaultSecret } from "../types";
import { formatFullTimestamp, formatTimestamp } from "../lib/format";
import {
  appendSuggestedHost,
  inferHostsFromSecretValue,
  parseVaultHosts,
} from "../lib/vaultHosts";

interface VaultTabProps {
  secrets: VaultSecret[];
  isKilled: boolean;
  onAdd: (input: { name: string; value: string; hosts: string[] }) => Promise<void>;
  onUpdateHosts: (secretId: string, hosts: string[]) => Promise<void>;
  onDelete: (secretId: string) => Promise<void>;
}

export const VaultTab = ({
  secrets,
  isKilled,
  onAdd,
  onUpdateHosts,
  onDelete,
}: VaultTabProps) => {
  const [name, setName] = useState("");
  const [value, setValue] = useState("");
  const [hostsText, setHostsText] = useState("");
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingHostsText, setEditingHostsText] = useState("");
  const [savingHostsId, setSavingHostsId] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const hostSuggestion = useMemo(
    () => inferHostsFromSecretValue(value),
    [value],
  );
  const currentHostsLower = useMemo(
    () => new Set(parseVaultHosts(hostsText).map((h) => h.toLowerCase())),
    [hostsText],
  );

  const handleSubmit = async () => {
    if (!name.trim() || !value.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      const hosts = parseVaultHosts(hostsText);
      await onAdd({ name: name.trim(), value: value.trim(), hosts });
      setName("");
      setValue("");
      setHostsText("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to save secret");
    } finally {
      setSaving(false);
    }
  };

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
    setEditError(null);
  };

  const cancelEditingHosts = () => {
    setEditingId(null);
    setEditingHostsText("");
    setEditError(null);
  };

  const handleSaveHosts = async (sec: VaultSecret) => {
    if (savingHostsId) return;
    setSavingHostsId(sec.id);
    setEditError(null);
    try {
      const hosts = parseVaultHosts(editingHostsText);
      await onUpdateHosts(sec.id, hosts);
      setEditingId(null);
      setEditingHostsText("");
    } catch (err) {
      setEditError(
        err instanceof Error ? err.message : "Failed to update allowed hosts",
      );
    } finally {
      setSavingHostsId(null);
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="max-w-3xl mx-auto px-6 py-6 space-y-4">
        {!isKilled && (
        <div
          role="group"
          aria-label="Add secret"
          className="p-4 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111111] space-y-3"
        >
          <div className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
            Add secret
          </div>
          <p className="text-xs text-neutral-500 dark:text-neutral-400 leading-relaxed">
            Post-quantum encrypted at rest (HKDF-SHA-256 + AES-256-GCM with
            per-secret salt &amp; IV). Plaintext is never shown again; Claire
            sees names and host scopes only.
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
            onChange={(e) => setHostsText(e.target.value)}
            onKeyDown={handleFieldKeyDown}
            placeholder="Allowed hosts (e.g. api.github.com, github.com)"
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
                Detected {hostSuggestion.provider} ·
              </span>
              {hostSuggestion.hosts.map((host) => {
                const alreadyAdded = currentHostsLower.has(host.toLowerCase());
                return (
                  <button
                    key={host}
                    type="button"
                    disabled={alreadyAdded}
                    onClick={() =>
                      setHostsText((curr) => appendSuggestedHost(curr, host))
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
                      </div>
                    )}
                  </div>

                  {!isKilled && (
                    <div className="flex items-center gap-1 shrink-0">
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
                      placeholder="Allowed hosts (e.g. api.github.com, github.com)"
                      autoFocus
                      autoComplete="off"
                      autoCorrect="off"
                      autoCapitalize="off"
                      spellCheck={false}
                      disabled={isSavingHosts}
                      className="w-full px-3 py-1.5 text-xs font-mono bg-transparent border border-neutral-200 dark:border-neutral-800 rounded-xl focus:outline-none focus:border-black dark:focus:border-white disabled:opacity-50"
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
                        {isSavingHosts ? "Saving…" : "Save hosts"}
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
    </div>
  );
};
