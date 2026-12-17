import {
  buildRedactionPatterns,
  hostAllowed,
  isBlockedPrivateHost,
  redactString,
  type VaultProxyRequestInput,
} from "@uriv/vault";
import type {
  LedgerEvent,
  OAuthTokenAuthMethod,
  VaultSecret,
  VaultSecretOAuthInfo,
} from "../../src/types";
import { parseOAuthScopes } from "../../src/lib/oauthProviders";
import {
  decryptSecretValue,
  encryptSecretValue,
  maskSecretValue,
  newId,
} from "./crypto";
import {
  appendEvent,
  normalizeSecretHosts,
  normalizeSecretName,
} from "./store";

type Row = Record<string, unknown>;

const OAUTH_STATE_TTL_MS = 15 * 60 * 1000;
const OAUTH_REFRESH_BUFFER_MS = 60 * 1000;
const OAUTH_REDACTION_MARKER = "[REDACTED_BY_DECLARE_VAULT]";

export interface EncryptedOAuthCredentials {
  refreshToken: string | null;
  clientSecret: string | null;
}

export interface StoredOAuthMetadata {
  provider: string | null;
  authorizeUrl: string;
  tokenUrl: string;
  clientId: string;
  scopes: string[];
  tokenAuthMethod: OAuthTokenAuthMethod;
  usePkce: boolean;
  hasRefreshToken: boolean;
  hasClientSecret: boolean;
  expiresAt: number | null;
  lastRefreshedAt: number | null;
  lastRefreshError: string | null;
}

export interface OAuthPendingStateRecord {
  state: string;
  projectId: string;
  secretName: string;
  actorEmail: string;
  issueId: string | null;
  provider: string | null;
  authorizeUrl: string;
  tokenUrl: string;
  clientId: string;
  clientSecret: string | null;
  scopes: string[];
  hosts: string[];
  codeVerifier: string;
  usePkce: boolean;
  tokenAuthMethod: OAuthTokenAuthMethod;
  returnPath: string;
  expiresAt: number;
  createdAt: number;
}

export interface OAuthTokenResponseData {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number | null;
  scope: string | null;
  tokenType: string | null;
}

const toBase64UrlBytes = (bytes: Uint8Array): string => {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

const toBase64Utf8 = (input: string): string => {
  const bytes = new TextEncoder().encode(input);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
};

export const validateOAuthHttpsUrl = (
  rawUrl: string,
  label = "OAuth URL",
): string => {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new Error(`${label} is required`);
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${label} must be a valid HTTPS URL`);
  }
  if (parsed.protocol !== "https:") {
    throw new Error(`${label} must use https://`);
  }
  if (parsed.username || parsed.password) {
    throw new Error(`${label} must not embed credentials`);
  }
  if (!parsed.hostname || isBlockedPrivateHost(parsed.hostname)) {
    throw new Error(`${label} cannot target localhost or a private host`);
  }
  return parsed.toString();
};

export const generatePkcePair = async (): Promise<{
  codeVerifier: string;
  codeChallenge: string;
}> => {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  const codeVerifier = toBase64UrlBytes(bytes);
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(codeVerifier),
  );
  const codeChallenge = toBase64UrlBytes(new Uint8Array(digest));
  return { codeVerifier, codeChallenge };
};

export const generateOAuthStateToken = (): string => {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return toBase64UrlBytes(bytes);
};

export const buildOAuthAuthorizeUrl = (input: {
  authorizeUrl: string;
  clientId: string;
  redirectUri: string;
  state: string;
  scopes?: string[];
  codeChallenge?: string | null;
  extraAuthParams?: Record<string, string>;
}): string => {
  const base = validateOAuthHttpsUrl(input.authorizeUrl, "Authorize URL");
  const url = new URL(base);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("client_id", input.clientId.trim());
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("state", input.state);
  const scopes = parseOAuthScopes(input.scopes ?? []);
  if (scopes.length > 0) {
    url.searchParams.set("scope", scopes.join(" "));
  }
  if (input.codeChallenge) {
    url.searchParams.set("code_challenge", input.codeChallenge);
    url.searchParams.set("code_challenge_method", "S256");
  }
  if (input.extraAuthParams) {
    for (const [k, v] of Object.entries(input.extraAuthParams)) {
      const key = k.trim();
      const val = v.trim();
      if (!key || !val) continue;
      if (
        key === "response_type" ||
        key === "client_id" ||
        key === "redirect_uri" ||
        key === "state" ||
        key === "code_challenge" ||
        key === "code_challenge_method"
      ) {
        continue;
      }
      url.searchParams.set(key, val);
    }
  }
  return url.toString();
};

export const resolveEffectiveTokenAuthMethod = (
  method: OAuthTokenAuthMethod | string | null | undefined,
  hasClientSecret: boolean,
  provider?: string | null,
): "basic" | "body" | "none" => {
  if (method === "basic" && hasClientSecret) return "basic";
  if (method === "none") return "none";
  if (method === "body") return "body";
  const prov = (provider ?? "").trim().toLowerCase();
  if (hasClientSecret && (prov === "x" || prov === "twitter" || prov === "reddit")) {
    return "basic";
  }
  return "body";
};

export const scrubOAuthText = (
  raw: string,
  sensitiveValues: Array<string | null | undefined>,
): string => {
  const nonEmpty = sensitiveValues
    .map((v) => (typeof v === "string" ? v.trim() : ""))
    .filter((v) => v.length >= 4);
  if (nonEmpty.length === 0) return raw;
  const patterns = buildRedactionPatterns(nonEmpty.map((value) => ({ value })));
  return redactString(raw, patterns, OAUTH_REDACTION_MARKER);
};

export const parseOAuthTokenResponse = async (
  res: Response,
  sensitiveValues: Array<string | null | undefined> = [],
): Promise<OAuthTokenResponseData> => {
  const rawText = await res.text();
  let parsed: Record<string, unknown> | null = null;
  try {
    const json = JSON.parse(rawText) as unknown;
    if (json && typeof json === "object" && !Array.isArray(json)) {
      parsed = json as Record<string, unknown>;
    }
  } catch {
    if (rawText.includes("access_token=") || rawText.includes("error=")) {
      const params = new URLSearchParams(rawText);
      const obj: Record<string, unknown> = {};
      params.forEach((v, k) => {
        obj[k] = v;
      });
      if (Object.keys(obj).length > 0) parsed = obj;
    }
  }

  if (!res.ok) {
    const errCode =
      typeof parsed?.error === "string" ? parsed.error : `HTTP ${res.status}`;
    const errDesc =
      typeof parsed?.error_description === "string"
        ? parsed.error_description
        : typeof parsed?.message === "string"
          ? parsed.message
          : rawText.slice(0, 240);
    const detail = errDesc && errDesc !== errCode ? `${errCode}: ${errDesc}` : errCode;
    throw new Error(
      scrubOAuthText(
        `OAuth token request failed (${res.status}): ${detail}`.trim(),
        sensitiveValues,
      ),
    );
  }

  if (!parsed || typeof parsed.access_token !== "string" || !parsed.access_token.trim()) {
    const errDesc =
      typeof parsed?.error_description === "string"
        ? parsed.error_description
        : typeof parsed?.error === "string"
          ? parsed.error
          : "Missing access_token in OAuth token response";
    throw new Error(scrubOAuthText(errDesc, sensitiveValues));
  }

  const rawExpires = parsed.expires_in;
  const expiresInNum =
    typeof rawExpires === "number"
      ? rawExpires
      : typeof rawExpires === "string" && rawExpires.trim()
        ? Number(rawExpires)
        : NaN;

  return {
    accessToken: parsed.access_token.trim(),
    refreshToken:
      typeof parsed.refresh_token === "string" && parsed.refresh_token.trim()
        ? parsed.refresh_token.trim()
        : null,
    expiresIn:
      Number.isFinite(expiresInNum) && expiresInNum > 0
        ? Math.floor(expiresInNum)
        : null,
    scope: typeof parsed.scope === "string" ? parsed.scope.trim() : null,
    tokenType:
      typeof parsed.token_type === "string" ? parsed.token_type.trim() : null,
  };
};

export const exchangeOAuthCode = async (input: {
  tokenUrl: string;
  code: string;
  redirectUri: string;
  clientId: string;
  clientSecret?: string | null;
  codeVerifier?: string | null;
  tokenAuthMethod?: OAuthTokenAuthMethod;
  provider?: string | null;
  baseFetch?: typeof fetch;
}): Promise<OAuthTokenResponseData> => {
  const tokenUrl = validateOAuthHttpsUrl(input.tokenUrl, "Token URL");
  const clientId = input.clientId.trim();
  const clientSecret = input.clientSecret?.trim() || null;
  const hasSecret = Boolean(clientSecret);
  const authMethod = resolveEffectiveTokenAuthMethod(
    input.tokenAuthMethod,
    hasSecret,
    input.provider,
  );

  const form = new URLSearchParams();
  form.set("grant_type", "authorization_code");
  form.set("code", input.code.trim());
  form.set("redirect_uri", input.redirectUri);
  if (input.codeVerifier) {
    form.set("code_verifier", input.codeVerifier);
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
  };

  if (authMethod === "basic" && clientSecret) {
    headers.Authorization = `Basic ${toBase64Utf8(`${clientId}:${clientSecret}`)}`;
  } else {
    form.set("client_id", clientId);
    if (authMethod === "body" && clientSecret) {
      form.set("client_secret", clientSecret);
    }
  }

  const doFetch = input.baseFetch ?? fetch;
  const sensitive = [input.code, input.clientSecret, input.codeVerifier];
  try {
    const res = await doFetch(tokenUrl, {
      method: "POST",
      headers,
      body: form.toString(),
    });
    return await parseOAuthTokenResponse(res, sensitive);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(scrubOAuthText(msg, sensitive));
  }
};

export const refreshOAuthToken = async (input: {
  tokenUrl: string;
  refreshToken: string;
  clientId: string;
  clientSecret?: string | null;
  tokenAuthMethod?: OAuthTokenAuthMethod;
  provider?: string | null;
  scopes?: string[];
  baseFetch?: typeof fetch;
}): Promise<OAuthTokenResponseData> => {
  const tokenUrl = validateOAuthHttpsUrl(input.tokenUrl, "Token URL");
  const clientId = input.clientId.trim();
  const clientSecret = input.clientSecret?.trim() || null;
  const hasSecret = Boolean(clientSecret);
  const authMethod = resolveEffectiveTokenAuthMethod(
    input.tokenAuthMethod,
    hasSecret,
    input.provider,
  );

  const form = new URLSearchParams();
  form.set("grant_type", "refresh_token");
  form.set("refresh_token", input.refreshToken.trim());

  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
    Accept: "application/json",
  };

  if (authMethod === "basic" && clientSecret) {
    headers.Authorization = `Basic ${toBase64Utf8(`${clientId}:${clientSecret}`)}`;
  } else {
    form.set("client_id", clientId);
    if (authMethod === "body" && clientSecret) {
      form.set("client_secret", clientSecret);
    }
  }

  const doFetch = input.baseFetch ?? fetch;
  const sensitive = [input.refreshToken, input.clientSecret];
  try {
    const res = await doFetch(tokenUrl, {
      method: "POST",
      headers,
      body: form.toString(),
    });
    return await parseOAuthTokenResponse(res, sensitive);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new Error(scrubOAuthText(msg, sensitive));
  }
};

export const sanitizeReturnPath = (raw: string | null | undefined, fallback: string): string => {
  if (!raw) return fallback;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) return fallback;
  return trimmed.split("#")[0].split("?")[0] || fallback;
};

export const createOAuthPendingState = async (
  db: D1Database,
  masterSecret: string,
  input: {
    projectId: string;
    secretName: string;
    actorEmail: string;
    issueId?: string | null;
    provider?: string | null;
    authorizeUrl: string;
    tokenUrl: string;
    clientId: string;
    clientSecret?: string | null;
    scopes: string[];
    hosts: string[];
    codeVerifier: string;
    usePkce: boolean;
    tokenAuthMethod: OAuthTokenAuthMethod;
    returnPath: string;
    now?: number;
  },
): Promise<{ state: string; expiresAt: number }> => {
  const now = input.now ?? Date.now();
  const state = generateOAuthStateToken();
  const expiresAt = now + OAUTH_STATE_TTL_MS;
  const encryptedClientSecret = input.clientSecret?.trim()
    ? await encryptSecretValue(masterSecret, input.clientSecret.trim())
    : null;

  await db
    .prepare("DELETE FROM oauth_pending_states WHERE expires_at <= ?")
    .bind(now)
    .run()
    .catch(() => {});

  await db
    .prepare(
      `INSERT INTO oauth_pending_states
       (state, project_id, secret_name, actor_email, issue_id, provider, authorize_url, token_url, client_id, encrypted_client_secret, scopes_json, hosts_json, code_verifier, use_pkce, token_auth_method, return_path, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      state,
      input.projectId,
      normalizeSecretName(input.secretName),
      input.actorEmail.trim().toLowerCase(),
      input.issueId ?? null,
      input.provider ?? null,
      input.authorizeUrl,
      input.tokenUrl,
      input.clientId.trim(),
      encryptedClientSecret,
      JSON.stringify(parseOAuthScopes(input.scopes)),
      JSON.stringify(normalizeSecretHosts(input.hosts)),
      input.codeVerifier,
      input.usePkce ? 1 : 0,
      input.tokenAuthMethod,
      sanitizeReturnPath(input.returnPath, "/"),
      expiresAt,
      now,
    )
    .run();

  return { state, expiresAt };
};

export const consumeOAuthPendingState = async (
  db: D1Database,
  masterSecret: string,
  state: string,
  now = Date.now(),
): Promise<OAuthPendingStateRecord | null> => {
  const trimmed = state.trim();
  if (!trimmed) return null;
  const row = (await db
    .prepare("DELETE FROM oauth_pending_states WHERE state = ? RETURNING *")
    .bind(trimmed)
    .first()) as Row | null;
  if (!row) return null;
  const expiresAt = Number(row.expires_at ?? 0);
  if (!Number.isFinite(expiresAt) || expiresAt <= now) {
    return null;
  }

  let clientSecret: string | null = null;
  if (row.encrypted_client_secret) {
    clientSecret = await decryptSecretValue(
      masterSecret,
      String(row.encrypted_client_secret),
    );
  }

  const rawMethod = String(row.token_auth_method ?? "auto");
  const tokenAuthMethod: OAuthTokenAuthMethod =
    rawMethod === "basic" || rawMethod === "body" || rawMethod === "none"
      ? rawMethod
      : "auto";

  return {
    state: String(row.state),
    projectId: String(row.project_id),
    secretName: String(row.secret_name),
    actorEmail: String(row.actor_email),
    issueId: row.issue_id ? String(row.issue_id) : null,
    provider: row.provider ? String(row.provider) : null,
    authorizeUrl: String(row.authorize_url),
    tokenUrl: String(row.token_url),
    clientId: String(row.client_id),
    clientSecret,
    scopes: JSON.parse(String(row.scopes_json || "[]")) as string[],
    hosts: JSON.parse(String(row.hosts_json || "[]")) as string[],
    codeVerifier: String(row.code_verifier),
    usePkce: Number(row.use_pkce ?? 1) !== 0,
    tokenAuthMethod,
    returnPath: String(row.return_path || "/"),
    expiresAt,
    createdAt: Number(row.created_at ?? now),
  };
};

export const parseStoredOAuthMeta = (raw: unknown): VaultSecretOAuthInfo | null => {
  if (!raw || typeof raw !== "string") return null;
  try {
    const parsed = JSON.parse(raw) as Partial<VaultSecretOAuthInfo>;
    if (!parsed || typeof parsed !== "object") return null;
    const method = parsed.tokenAuthMethod;
    return {
      provider: typeof parsed.provider === "string" ? parsed.provider : null,
      authorizeUrl: String(parsed.authorizeUrl ?? ""),
      tokenUrl: String(parsed.tokenUrl ?? ""),
      clientId: String(parsed.clientId ?? ""),
      scopes: Array.isArray(parsed.scopes)
        ? parsed.scopes.map((s) => String(s))
        : [],
      tokenAuthMethod:
        method === "basic" || method === "body" || method === "none"
          ? method
          : "auto",
      usePkce: parsed.usePkce !== false,
      hasRefreshToken: Boolean(parsed.hasRefreshToken),
      hasClientSecret: Boolean(parsed.hasClientSecret),
      expiresAt:
        typeof parsed.expiresAt === "number" && Number.isFinite(parsed.expiresAt)
          ? parsed.expiresAt
          : null,
      lastRefreshedAt:
        typeof parsed.lastRefreshedAt === "number" &&
        Number.isFinite(parsed.lastRefreshedAt)
          ? parsed.lastRefreshedAt
          : null,
      lastRefreshError:
        typeof parsed.lastRefreshError === "string" &&
        parsed.lastRefreshError.trim()
          ? parsed.lastRefreshError
          : null,
    };
  } catch {
    return null;
  }
};

const mapOAuthRowToVaultSecret = (r: Row): VaultSecret => {
  const kind = String(r.secret_kind ?? "static") === "oauth2" ? "oauth2" : "static";
  const oauth = kind === "oauth2" ? parseStoredOAuthMeta(r.oauth_meta_json) : null;
  return {
    id: String(r.id),
    projectId: String(r.project_id),
    name: String(r.name),
    hosts: JSON.parse(String(r.hosts_json || "[]")) as string[],
    hint: String(r.hint),
    kind,
    oauth,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  };
};

export const getExistingOAuthClientSecret = async (
  db: D1Database,
  masterSecret: string,
  projectId: string,
  secretName: string,
  expectedTokenUrl?: string,
): Promise<string | null> => {
  const normalizedName = normalizeSecretName(secretName);
  if (!normalizedName) return null;
  const row = (await db
    .prepare(
      "SELECT secret_kind, oauth_meta_json, encrypted_oauth_json FROM project_secrets WHERE project_id = ? AND name = ? LIMIT 1",
    )
    .bind(projectId, normalizedName)
    .first()) as Row | null;
  if (!row || String(row.secret_kind ?? "static") !== "oauth2") return null;
  const meta = parseStoredOAuthMeta(row.oauth_meta_json);
  if (expectedTokenUrl && meta && meta.tokenUrl !== expectedTokenUrl) {
    return null;
  }
  if (!row.encrypted_oauth_json) return null;
  try {
    const rawCreds = await decryptSecretValue(
      masterSecret,
      String(row.encrypted_oauth_json),
    );
    const parsed = JSON.parse(rawCreds) as EncryptedOAuthCredentials;
    return parsed.clientSecret?.trim() || null;
  } catch {
    return null;
  }
};

export const upsertOAuthVaultSecret = async (
  db: D1Database,
  masterSecret: string,
  input: {
    projectId: string;
    actorEmail: string;
    name: string;
    provider?: string | null;
    authorizeUrl: string;
    tokenUrl: string;
    clientId: string;
    clientSecret?: string | null;
    scopes: string[];
    hosts: string[];
    tokenAuthMethod: OAuthTokenAuthMethod;
    usePkce: boolean;
    accessToken: string;
    refreshToken?: string | null;
    expiresIn?: number | null;
    now?: number;
  },
): Promise<{ secret: VaultSecret; event: LedgerEvent }> => {
  const name = normalizeSecretName(input.name);
  if (!name) throw new Error("Secret name is required");
  const accessToken = input.accessToken.trim();
  if (!accessToken) throw new Error("Access token is required");

  const hosts = normalizeSecretHosts(input.hosts);
  const scopes = parseOAuthScopes(input.scopes);
  const now = input.now ?? Date.now();
  const expiresAt =
    input.expiresIn != null && Number.isFinite(input.expiresIn) && input.expiresIn > 0
      ? now + input.expiresIn * 1000
      : null;

  const encryptedValue = await encryptSecretValue(masterSecret, accessToken);
  const hint = maskSecretValue(accessToken);
  const creds: EncryptedOAuthCredentials = {
    refreshToken: input.refreshToken?.trim() || null,
    clientSecret: input.clientSecret?.trim() || null,
  };
  const encryptedOAuthJson = await encryptSecretValue(
    masterSecret,
    JSON.stringify(creds),
  );

  const meta: StoredOAuthMetadata = {
    provider: input.provider ?? null,
    authorizeUrl: input.authorizeUrl,
    tokenUrl: input.tokenUrl,
    clientId: input.clientId.trim(),
    scopes,
    tokenAuthMethod: input.tokenAuthMethod,
    usePkce: input.usePkce,
    hasRefreshToken: Boolean(creds.refreshToken),
    hasClientSecret: Boolean(creds.clientSecret),
    expiresAt,
    lastRefreshedAt: now,
    lastRefreshError: null,
  };

  const existing = (await db
    .prepare(
      "SELECT id FROM project_secrets WHERE project_id = ? AND name = ? LIMIT 1",
    )
    .bind(input.projectId, name)
    .first()) as Row | null;

  let id: string;
  let action: string;
  if (existing) {
    id = String(existing.id);
    action = "secret.updated";
    await db
      .prepare(
        `UPDATE project_secrets
         SET encrypted_value = ?, hosts_json = ?, hint = ?, secret_kind = 'oauth2', oauth_meta_json = ?, encrypted_oauth_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        encryptedValue,
        JSON.stringify(hosts),
        hint,
        JSON.stringify(meta),
        encryptedOAuthJson,
        now,
        id,
      )
      .run();
  } else {
    id = newId("sec");
    action = "secret.added";
    await db
      .prepare(
        `INSERT INTO project_secrets
         (id, project_id, name, encrypted_value, hosts_json, hint, secret_kind, oauth_meta_json, encrypted_oauth_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 'oauth2', ?, ?, ?, ?)`,
      )
      .bind(
        id,
        input.projectId,
        name,
        encryptedValue,
        JSON.stringify(hosts),
        hint,
        JSON.stringify(meta),
        encryptedOAuthJson,
        now,
        now,
      )
      .run();
  }

  const event = await appendEvent(db, {
    projectId: input.projectId,
    actor: input.actorEmail,
    action,
    summary: `${action === "secret.added" ? "Connected" : "Reconnected"} OAuth vault secret "${name}"${
      hosts.length > 0 ? ` (hosts: ${hosts.join(", ")})` : ""
    }`,
    targetType: "secret",
    targetId: id,
    metadata: {
      name,
      hosts,
      kind: "oauth2",
      provider: meta.provider,
    },
  });

  const row = (await db
    .prepare(
      "SELECT id, project_id, name, hosts_json, hint, secret_kind, oauth_meta_json, created_at, updated_at FROM project_secrets WHERE id = ?",
    )
    .bind(id)
    .first()) as Row;

  return { secret: mapOAuthRowToVaultSecret(row), event };
};

export const refreshStoredOAuthSecret = async (
  db: D1Database,
  masterSecret: string,
  input: {
    projectId: string;
    secretId?: string;
    secretName?: string;
    baseFetch?: typeof fetch;
    now?: number;
  },
): Promise<
  | {
      ok: true;
      secret: VaultSecret;
      accessToken: string;
      refreshToken: string | null;
      clientSecret: string | null;
    }
  | { ok: false; status: number; secretName: string | null; error: string }
> => {
  const byId = input.secretId?.trim();
  const byName = input.secretName ? normalizeSecretName(input.secretName) : "";
  if (!byId && !byName) {
    return { ok: false, status: 400, secretName: null, error: "Secret identifier is required" };
  }

  const row = (byId
    ? await db
        .prepare(
          "SELECT id, project_id, name, encrypted_value, hosts_json, hint, secret_kind, oauth_meta_json, encrypted_oauth_json, created_at, updated_at FROM project_secrets WHERE id = ? AND project_id = ? LIMIT 1",
        )
        .bind(byId, input.projectId)
        .first()
    : await db
        .prepare(
          "SELECT id, project_id, name, encrypted_value, hosts_json, hint, secret_kind, oauth_meta_json, encrypted_oauth_json, created_at, updated_at FROM project_secrets WHERE project_id = ? AND name = ? LIMIT 1",
        )
        .bind(input.projectId, byName)
        .first()) as Row | null;

  if (!row) {
    return {
      ok: false,
      status: 404,
      secretName: byName || null,
      error: "OAuth secret not found",
    };
  }

  const secretName = String(row.name);
  if (String(row.secret_kind ?? "static") !== "oauth2") {
    return {
      ok: false,
      status: 400,
      secretName,
      error: `Secret "${secretName}" is not an OAuth 2.0 connection`,
    };
  }

  const meta = parseStoredOAuthMeta(row.oauth_meta_json);
  if (!meta || !meta.tokenUrl || !meta.clientId) {
    return {
      ok: false,
      status: 400,
      secretName,
      error: `OAuth metadata missing for "${secretName}"`,
    };
  }

  let creds: EncryptedOAuthCredentials = { refreshToken: null, clientSecret: null };
  if (row.encrypted_oauth_json) {
    const decryptedJson = await decryptSecretValue(
      masterSecret,
      String(row.encrypted_oauth_json),
    );
    const parsed = JSON.parse(decryptedJson) as Partial<EncryptedOAuthCredentials>;
    creds = {
      refreshToken: typeof parsed.refreshToken === "string" ? parsed.refreshToken : null,
      clientSecret: typeof parsed.clientSecret === "string" ? parsed.clientSecret : null,
    };
  }

  if (!creds.refreshToken) {
    return {
      ok: false,
      status: 400,
      secretName,
      error: `Secret "${secretName}" has no refresh token — reconnect OAuth in Vault.`,
    };
  }

  const now = input.now ?? Date.now();
  try {
    const refreshed = await refreshOAuthToken({
      tokenUrl: meta.tokenUrl,
      refreshToken: creds.refreshToken,
      clientId: meta.clientId,
      clientSecret: creds.clientSecret,
      tokenAuthMethod: meta.tokenAuthMethod,
      provider: meta.provider,
      scopes: meta.scopes,
      baseFetch: input.baseFetch,
    });

    const nextRefreshToken = refreshed.refreshToken ?? creds.refreshToken;
    const nextCreds: EncryptedOAuthCredentials = {
      refreshToken: nextRefreshToken,
      clientSecret: creds.clientSecret,
    };
    const nextExpiresAt =
      refreshed.expiresIn != null ? now + refreshed.expiresIn * 1000 : meta.expiresAt;
    const nextMeta: VaultSecretOAuthInfo = {
      ...meta,
      hasRefreshToken: Boolean(nextRefreshToken),
      expiresAt: nextExpiresAt,
      lastRefreshedAt: now,
      lastRefreshError: null,
    };
    const nextEncryptedValue = await encryptSecretValue(
      masterSecret,
      refreshed.accessToken,
    );
    const nextEncryptedOAuth = await encryptSecretValue(
      masterSecret,
      JSON.stringify(nextCreds),
    );
    const nextHint = maskSecretValue(refreshed.accessToken);

    await db
      .prepare(
        `UPDATE project_secrets
         SET encrypted_value = ?, hint = ?, oauth_meta_json = ?, encrypted_oauth_json = ?, updated_at = ?
         WHERE id = ?`,
      )
      .bind(
        nextEncryptedValue,
        nextHint,
        JSON.stringify(nextMeta),
        nextEncryptedOAuth,
        now,
        String(row.id),
      )
      .run();

    const updatedRow: Row = {
      ...row,
      hint: nextHint,
      oauth_meta_json: JSON.stringify(nextMeta),
      updated_at: now,
    };
    return {
      ok: true,
      secret: mapOAuthRowToVaultSecret(updatedRow),
      accessToken: refreshed.accessToken,
      refreshToken: nextRefreshToken,
      clientSecret: creds.clientSecret,
    };
  } catch (err) {
    const msg = scrubOAuthText(
      err instanceof Error ? err.message : String(err),
      [creds.refreshToken, creds.clientSecret],
    ).slice(0, 300);

    const failedMeta: VaultSecretOAuthInfo = {
      ...meta,
      lastRefreshError: msg,
    };
    await db
      .prepare(
        "UPDATE project_secrets SET oauth_meta_json = ?, updated_at = ? WHERE id = ?",
      )
      .bind(JSON.stringify(failedMeta), now, String(row.id))
      .run()
      .catch(() => {});

    return {
      ok: false,
      status: 502,
      secretName,
      error: msg,
    };
  }
};

export const extractReferencedSecretNames = (
  req: VaultProxyRequestInput,
): Set<string> => {
  const names = new Set<string>();
  const addFromText = (text: string) => {
    const re = /\{\{\s*([^{}]+?)\s*\}\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text)) !== null) {
      const expr = m[1].trim();
      if (!expr) continue;
      if (/^oauth1:/i.test(expr)) {
        const parts = expr.slice(7).split(":");
        for (const p of parts.slice(0, 4)) {
          const clean = p.trim().toLowerCase();
          if (clean) names.add(clean);
        }
      } else if (/^base64:/i.test(expr)) {
        const parts = expr.slice(7).split(":");
        for (const p of parts.slice(0, 2)) {
          const clean = p.trim().toLowerCase();
          if (clean) names.add(clean);
        }
      } else {
        names.add(expr.toLowerCase());
      }
    }
  };

  addFromText(req.url ?? "");
  if (Array.isArray(req.headers)) {
    for (const [, val] of req.headers) {
      addFromText(String(val ?? ""));
    }
  } else if (req.headers && typeof req.headers === "object") {
    for (const val of Object.values(req.headers)) {
      addFromText(String(val ?? ""));
    }
  }
  if (typeof req.body === "string") {
    addFromText(req.body);
  }
  return names;
};

export const resolveVaultSecretsWithOAuthRefresh = async (input: {
  db: D1Database;
  masterSecret: string;
  projectId: string;
  referencedNames?: Set<string> | null;
  targetHost?: string | null;
  baseFetch?: typeof fetch;
  now?: number;
}): Promise<
  | {
      ok: true;
      vaultSecrets: Array<{ name: string; value: string; hosts: string[] }>;
      extraRedactionValues: string[];
    }
  | {
      ok: false;
      secretName: string;
      error: string;
    }
> => {
  const { results } = await input.db
    .prepare(
      `SELECT id, project_id, name, encrypted_value, hosts_json, hint, secret_kind, oauth_meta_json, encrypted_oauth_json, created_at, updated_at
       FROM project_secrets WHERE project_id = ? ORDER BY name ASC`,
    )
    .bind(input.projectId)
    .all();

  const now = input.now ?? Date.now();
  const vaultSecrets: Array<{ name: string; value: string; hosts: string[] }> = [];
  const extraRedactionValues: string[] = [];

  for (const r of results as Row[]) {
    const name = String(r.name);
    const hosts = JSON.parse(String(r.hosts_json || "[]")) as string[];
    const kind = String(r.secret_kind ?? "static");
    const isReferenced =
      input.referencedNames == null ||
      input.referencedNames.has(name.toLowerCase());

    let value = await decryptSecretValue(
      input.masterSecret,
      String(r.encrypted_value),
    );

    if (kind === "oauth2" && isReferenced) {
      const meta = parseStoredOAuthMeta(r.oauth_meta_json);
      let refreshToken: string | null = null;
      let clientSecret: string | null = null;
      if (r.encrypted_oauth_json) {
        try {
          const decryptedCreds = await decryptSecretValue(
            input.masterSecret,
            String(r.encrypted_oauth_json),
          );
          const parsedCreds = JSON.parse(
            decryptedCreds,
          ) as Partial<EncryptedOAuthCredentials>;
          refreshToken =
            typeof parsedCreds.refreshToken === "string"
              ? parsedCreds.refreshToken
              : null;
          clientSecret =
            typeof parsedCreds.clientSecret === "string"
              ? parsedCreds.clientSecret
              : null;
          if (refreshToken) extraRedactionValues.push(refreshToken);
          if (clientSecret) extraRedactionValues.push(clientSecret);
        } catch {
          // ignore malformed encrypted oauth payload here
        }
      }

      const hostPermitted =
        !input.targetHost || hostAllowed(input.targetHost, hosts);

      const needsRefresh =
        hostPermitted &&
        Boolean(meta?.hasRefreshToken) &&
        meta?.expiresAt != null &&
        meta.expiresAt <= now + OAUTH_REFRESH_BUFFER_MS;

      if (needsRefresh) {
        const refreshed = await refreshStoredOAuthSecret(
          input.db,
          input.masterSecret,
          {
            projectId: input.projectId,
            secretId: r.id ? String(r.id) : undefined,
            secretName: name,
            baseFetch: input.baseFetch,
            now,
          },
        );
        if (!refreshed.ok) {
          return {
            ok: false,
            secretName: name,
            error: refreshed.error,
          };
        }
        value = refreshed.accessToken;
        if (refreshed.refreshToken) extraRedactionValues.push(refreshed.refreshToken);
        if (refreshed.clientSecret) extraRedactionValues.push(refreshed.clientSecret);
      }
    }

    vaultSecrets.push({ name, value, hosts });
  }

  return { ok: true, vaultSecrets, extraRedactionValues };
};
