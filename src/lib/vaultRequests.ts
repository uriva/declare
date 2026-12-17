import { hostAllowed, isBlockedPrivateHost } from "@uriv/vault";
import type {
  Issue,
  IssueVaultHostUpdateRequest,
  IssueVaultOAuthRequest,
  IssueVaultRequest,
  IssueVaultSecretRequest,
  OAuthTokenAuthMethod,
  VaultSecret,
} from "../types";
import { getOAuthProviderPreset, parseOAuthScopes } from "./oauthProviders";

export const MAX_ISSUE_VAULT_REQUESTS = 8;
const MAX_HOSTS_PER_REQUEST = 12;
const MAX_DESCRIPTION_LEN = 240;
const MAX_LABEL_LEN = 80;

const sanitizeSecretKeyName = (raw: unknown): string =>
  typeof raw === "string"
    ? raw
        .trim()
        .replace(/[^a-zA-Z0-9_-]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 64)
    : "";

const sanitizeHostList = (raw: unknown): string[] => {
  const arr = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(/[,\s]+/)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of arr) {
    if (out.length >= MAX_HOSTS_PER_REQUEST) break;
    if (typeof item !== "string") continue;
    const cleaned = item
      .trim()
      .replace(/^https?:\/\//i, "")
      .replace(/\/.*$/, "");
    if (!cleaned) continue;
    const lower = cleaned.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    out.push(cleaned);
  }
  return out;
};

const sanitizeOptionalText = (raw: unknown, maxLen: number): string | undefined => {
  if (typeof raw !== "string") return undefined;
  const cleaned = raw.replace(/\s+/g, " ").trim().slice(0, maxLen);
  return cleaned || undefined;
};

const sanitizeHttpsPublicUrl = (raw: unknown): string | null => {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.username || parsed.password) return null;
    if (!parsed.hostname || isBlockedPrivateHost(parsed.hostname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
};

const sanitizeTokenAuthMethod = (
  raw: unknown,
  fallback: OAuthTokenAuthMethod = "auto",
): OAuthTokenAuthMethod => {
  if (raw === "basic" || raw === "body" || raw === "none" || raw === "auto") {
    return raw;
  }
  return fallback;
};

const sanitizeExtraAuthParams = (
  raw: unknown,
): Record<string, string> | undefined => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const key = k.trim();
    if (!key || typeof v !== "string") continue;
    const val = v.trim();
    if (!val) continue;
    out[key] = val.slice(0, 200);
  }
  return Object.keys(out).length > 0 ? out : undefined;
};

export const sanitizeIssueVaultRequests = (
  raw: unknown,
): IssueVaultRequest[] | null => {
  let items: unknown = raw;
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      items = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(items)) return null;

  const out: IssueVaultRequest[] = [];
  const secretIdxByLower = new Map<string, number>();
  const hostIdxByLower = new Map<string, number>();
  const oauthIdxByLower = new Map<string, number>();

  for (const entry of items) {
    if (!entry || typeof entry !== "object") continue;
    const obj = entry as Record<string, unknown>;
    const rawKind = typeof obj.kind === "string" ? obj.kind.trim().toLowerCase() : "secret";

    if (rawKind === "hosts" || rawKind === "host_update") {
      const secretName = sanitizeSecretKeyName(obj.secretName ?? obj.name);
      const addHosts = sanitizeHostList(obj.addHosts ?? obj.hosts);
      if (!secretName || addHosts.length === 0) continue;
      const description = sanitizeOptionalText(obj.description, MAX_DESCRIPTION_LEN);
      const lower = secretName.toLowerCase();
      const existingIdx = hostIdxByLower.get(lower);
      if (existingIdx !== undefined) {
        const existing = out[existingIdx] as IssueVaultHostUpdateRequest;
        existing.addHosts = sanitizeHostList([...existing.addHosts, ...addHosts]);
        if (!existing.description && description) {
          existing.description = description;
        }
        continue;
      }
      if (out.length >= MAX_ISSUE_VAULT_REQUESTS) break;
      const req: IssueVaultHostUpdateRequest = {
        kind: "hosts",
        secretName,
        addHosts,
        ...(description ? { description } : {}),
      };
      hostIdxByLower.set(lower, out.length);
      out.push(req);
      continue;
    }

    if (rawKind === "oauth" || rawKind === "oauth2") {
      const preset = getOAuthProviderPreset(
        typeof obj.provider === "string" ? obj.provider : null,
      );
      const name = sanitizeSecretKeyName(
        obj.name ?? preset?.defaultSecretName,
      );
      const authorizeUrl = sanitizeHttpsPublicUrl(
        obj.authorizeUrl ?? preset?.authorizeUrl,
      );
      const tokenUrl = sanitizeHttpsPublicUrl(obj.tokenUrl ?? preset?.tokenUrl);
      if (!name || !authorizeUrl || !tokenUrl) continue;

      const lower = name.toLowerCase();
      if (oauthIdxByLower.has(lower)) continue;
      if (out.length >= MAX_ISSUE_VAULT_REQUESTS) break;

      const scopes =
        obj.scopes !== undefined
          ? parseOAuthScopes(
              Array.isArray(obj.scopes)
                ? obj.scopes.map(String)
                : String(obj.scopes ?? ""),
            )
          : [...(preset?.defaultScopes ?? [])];

      const hosts = sanitizeHostList(
        obj.hosts !== undefined ? obj.hosts : preset?.defaultHosts ?? [],
      );
      const label = sanitizeOptionalText(
        obj.label ?? preset?.label,
        MAX_LABEL_LEN,
      );
      const clientId = sanitizeOptionalText(obj.clientId, 200);
      const description = sanitizeOptionalText(
        obj.description,
        MAX_DESCRIPTION_LEN,
      );
      const requireClientSecret =
        typeof obj.requireClientSecret === "boolean"
          ? obj.requireClientSecret
          : preset?.defaultRequireClientSecret;
      const usePkce =
        typeof obj.usePkce === "boolean"
          ? obj.usePkce
          : preset?.usePkce ?? true;
      const tokenAuthMethod = sanitizeTokenAuthMethod(
        obj.tokenAuthMethod,
        preset?.tokenAuthMethod ?? "auto",
      );
      const extraAuthParams =
        sanitizeExtraAuthParams(obj.extraAuthParams) ??
        (preset?.extraAuthParams ? { ...preset.extraAuthParams } : undefined);

      const req: IssueVaultOAuthRequest = {
        kind: "oauth",
        name,
        ...(preset && preset.id !== "custom"
          ? { provider: preset.id }
          : typeof obj.provider === "string" && obj.provider.trim()
            ? { provider: obj.provider.trim().toLowerCase() }
            : {}),
        ...(label ? { label } : {}),
        authorizeUrl,
        tokenUrl,
        scopes,
        hosts,
        ...(clientId ? { clientId } : {}),
        ...(requireClientSecret !== undefined ? { requireClientSecret } : {}),
        usePkce,
        tokenAuthMethod,
        ...(extraAuthParams ? { extraAuthParams } : {}),
        ...(description ? { description } : {}),
      };
      oauthIdxByLower.set(lower, out.length);
      out.push(req);
      continue;
    }

    // Default: static secret request
    const name = sanitizeSecretKeyName(obj.name);
    if (!name) continue;
    const lower = name.toLowerCase();
    if (secretIdxByLower.has(lower)) continue;
    if (out.length >= MAX_ISSUE_VAULT_REQUESTS) break;
    const hosts = sanitizeHostList(obj.hosts);
    const description = sanitizeOptionalText(obj.description, MAX_DESCRIPTION_LEN);
    const req: IssueVaultSecretRequest = {
      kind: "secret",
      name,
      hosts,
      ...(description ? { description } : {}),
      ...(obj.optional === true ? { optional: true } : {}),
    };
    secretIdxByLower.set(lower, out.length);
    out.push(req);
  }

  return out.length > 0 ? out : null;
};

export const parseStoredIssueVaultRequests = (
  raw: unknown,
): IssueVaultRequest[] | null => {
  if (!raw) return null;
  return sanitizeIssueVaultRequests(raw);
};

export const findLatestVaultRequestsTarget = (issue: {
  vaultRequests?: IssueVaultRequest[] | null;
  comments?: Array<{ id: string; vaultRequests?: IssueVaultRequest[] | null }>;
}): "issue" | string | null => {
  const comments = issue.comments ?? [];
  for (let i = comments.length - 1; i >= 0; i--) {
    if (comments[i].vaultRequests && comments[i].vaultRequests!.length > 0) {
      return comments[i].id;
    }
  }
  return issue.vaultRequests && issue.vaultRequests.length > 0 ? "issue" : null;
};

const hostsCoverRequired = (
  existingHosts: string[],
  requiredHosts: string[],
): boolean => {
  if (requiredHosts.length === 0) return true;
  if (existingHosts.length === 0) return false;
  return requiredHosts.every(
    (reqHost) =>
      existingHosts.some((h) => h.toLowerCase() === reqHost.toLowerCase()) ||
      (!reqHost.startsWith("*.") && hostAllowed(reqHost, existingHosts)),
  );
};

export const isVaultRequestSatisfied = (
  req: IssueVaultRequest,
  secrets: VaultSecret[],
): boolean => {
  if (req.kind === "secret") {
    const match = secrets.find(
      (s) => s.name.toLowerCase() === req.name.toLowerCase(),
    );
    if (!match) return false;
    return hostsCoverRequired(match.hosts, req.hosts);
  }

  if (req.kind === "hosts") {
    const match = secrets.find(
      (s) => s.name.toLowerCase() === req.secretName.toLowerCase(),
    );
    if (!match) return false;
    return hostsCoverRequired(match.hosts, req.addHosts);
  }

  const match = secrets.find(
    (s) => s.name.toLowerCase() === req.name.toLowerCase(),
  );
  if (!match || match.kind !== "oauth2") return false;
  if (match.oauth?.lastRefreshError) return false;
  return hostsCoverRequired(match.hosts, req.hosts);
};
