import type { VaultAccessLog } from "../types";

export const filterVaultAccessLogs = (
  logs: VaultAccessLog[],
  opts: { query?: string; onlyBlocked?: boolean } = {},
): VaultAccessLog[] => {
  const normalizedQuery = opts.query?.trim().toLowerCase() ?? "";
  return logs.filter((log) => {
    if (opts.onlyBlocked && log.action !== "vault.proxy_blocked") {
      return false;
    }
    if (!normalizedQuery) return true;
    const statusText = log.status != null ? String(log.status) : "";
    return (
      log.summary.toLowerCase().includes(normalizedQuery) ||
      log.actor.toLowerCase().includes(normalizedQuery) ||
      log.action.toLowerCase().includes(normalizedQuery) ||
      (log.method?.toLowerCase().includes(normalizedQuery) ?? false) ||
      (log.host?.toLowerCase().includes(normalizedQuery) ?? false) ||
      (log.path?.toLowerCase().includes(normalizedQuery) ?? false) ||
      statusText.includes(normalizedQuery) ||
      (log.errorCode?.toLowerCase().includes(normalizedQuery) ?? false) ||
      log.secretsUsed.some((s) => s.toLowerCase().includes(normalizedQuery))
    );
  });
};

export const formatVaultAccessErrorCode = (
  code: string | null | undefined,
): string | null => {
  const clean = code?.trim();
  if (!clean) return null;
  if (clean === "host_not_allowed") return "Host not allowed";
  if (clean === "blocked_host") return "Blocked private or disallowed host";
  return clean;
};
