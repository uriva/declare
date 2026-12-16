export interface DecryptedVaultSecret {
  name: string;
  value: string;
  hosts: string[];
}

export interface VaultProxyRequestInput {
  url: string;
  method?: string;
  headers?: Array<[string, string]> | Record<string, string>;
  body?: BodyInit | null;
  contentType?: string | null;
}

export interface VaultProxyBlockedError {
  ok: false;
  status: number;
  error: string;
  code:
    | "invalid_request"
    | "blocked_host"
    | "host_not_allowed"
    | "missing_secret"
    | "upstream_error";
  host?: string;
  path?: string;
  method?: string;
  secretName?: string;
  allowedHosts?: string[];
}

export interface VaultProxySuccessResult {
  ok: true;
  status: number;
  statusText: string;
  headers: Array<[string, string]>;
  body: Uint8Array;
  contentType: string | null;
  host: string;
  path: string;
  method: string;
  secretsUsed: string[];
  unsubstitutedPlaceholders: string[];
}

export type VaultProxyResult = VaultProxySuccessResult | VaultProxyBlockedError;

export const VAULT_REDACTION_MARKER = "[REDACTED_BY_DECLARE_VAULT]";

const ALLOWED_METHODS = new Set([
  "GET",
  "HEAD",
  "POST",
  "PUT",
  "PATCH",
  "DELETE",
  "OPTIONS",
]);

const BLOCKED_REQUEST_HEADERS = new Set([
  "host",
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "content-length",
]);

const SKIPPED_RESPONSE_HEADERS = new Set([
  "connection",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "content-encoding",
  "content-length",
  "set-cookie",
]);

// Only substitute placeholders in auth-shaped query params (anti-exfiltration on write hosts).
const ALLOWED_URL_QUERY_PARAMS = new Set([
  "key",
  "api_key",
  "apikey",
  "token",
  "access_token",
  "auth",
  "auth_token",
  "secret",
  "client_secret",
  "app_token",
  "private_token",
  "password",
  "pwd",
  "sig",
]);

// Only substitute placeholders in exact top-level auth-shaped body fields with
// pure credential expressions (deliberately omitting generic keys like "key" or "note").
const ALLOWED_BODY_AUTH_FIELDS = new Set([
  "token",
  "_token",
  "api_key",
  "apikey",
  "access_token",
  "accesstoken",
  "auth_token",
  "authtoken",
  "secret",
  "client_secret",
  "clientsecret",
  "apitoken",
  "api_token",
  "private_token",
  "privatetoken",
  "app_token",
  "apptoken",
  "password",
]);

const PURE_CREDENTIAL_VALUE_RE =
  /^(?:(?:Bearer|Basic|Token)\s+)?\{\{\s*[^{}]+?\s*\}\}$/i;
const PLACEHOLDER_RE_SOURCE = /\{\{\s*([^{}]+?)\s*\}\}/.source;
const TELEGRAM_BOT_PATH_RE_SOURCE = /\/bot\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}(?=\/|$)/.source;
const MIN_REDACT_LEN = 6;
const MAX_BODY_INSPECT_BYTES = 1_048_576;
const PROXY_TIMEOUT_MS = 25_000;

const toBase64 = (value: string): string => {
  const bytes = new TextEncoder().encode(value);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
};

export const isBlockedPrivateHost = (host: string): boolean => {
  const h = host.toLowerCase().trim().replace(/\.$/, "");
  if (!h) return true;
  if (
    h === "localhost" ||
    h === "0.0.0.0" ||
    h === "::1" ||
    h === "[::1]" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h === "metadata.google.internal"
  ) {
    return true;
  }
  if (/^\d+$/.test(h) || /^0x[0-9a-f]+$/i.test(h)) return true;
  if (/^0\./.test(h)) return true;
  if (/^127\./.test(h)) return true;
  if (/^10\./.test(h)) return true;
  if (/^192\.168\./.test(h)) return true;
  if (/^169\.254\./.test(h)) return true;
  const m172 = h.match(/^172\.(\d+)\./);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) return true;
  const m100 = h.match(/^100\.(\d+)\./);
  if (m100 && Number(m100[1]) >= 64 && Number(m100[1]) <= 127) return true;
  const unbracketed = h.replace(/^\[|\]$/g, "");
  if (
    unbracketed.includes(":") &&
    (unbracketed === "::" ||
      unbracketed === "::1" ||
      unbracketed.startsWith("fe80:") ||
      unbracketed.startsWith("fc") ||
      unbracketed.startsWith("fd") ||
      unbracketed.startsWith("::ffff:"))
  ) {
    return true;
  }
  return false;
};

export const hostMatchesVaultPattern = (
  host: string,
  pattern: string,
): boolean => {
  const h = host.toLowerCase().trim().replace(/\.$/, "");
  const p = pattern
    .toLowerCase()
    .trim()
    .replace(/^https?:\/\//, "")
    .split("/")[0]
    .replace(/:\d+$/, "")
    .replace(/\.$/, "");
  if (!h || !p || p === "*" || p === "*.") return false;
  if (p.startsWith("*.")) {
    const suffix = p.slice(1); // ".example.com"
    return h.endsWith(suffix) && h.length > suffix.length;
  }
  return h === p;
};

export const buildVaultRedactionPatterns = (
  secrets: Array<Pick<DecryptedVaultSecret, "value">>,
): string[] => {
  const set = new Set<string>();
  for (const sec of secrets) {
    const val = sec.value;
    if (typeof val !== "string" || val.length < MIN_REDACT_LEN) continue;
    set.add(val);
    const urlEnc = encodeURIComponent(val);
    if (urlEnc.length >= MIN_REDACT_LEN) set.add(urlEnc);
    const b64 = toBase64(val);
    if (b64.length >= MIN_REDACT_LEN) set.add(b64);
    const colonB64 = toBase64(`${val}:`);
    if (colonB64.length >= MIN_REDACT_LEN) set.add(colonB64);
    const gitB64 = toBase64(`x-access-token:${val}`);
    if (gitB64.length >= MIN_REDACT_LEN) set.add(gitB64);
  }
  return [...set].sort((a, b) => b.length - a.length);
};

export const redactVaultString = (text: string, patterns: string[]): string => {
  if (!text || patterns.length === 0) return text;
  let out = text;
  for (const pat of patterns) {
    if (out.includes(pat)) {
      out = out.split(pat).join(VAULT_REDACTION_MARKER);
    }
  }
  return out;
};

const isTextLikeContentType = (contentType: string | null): boolean => {
  if (!contentType) return true;
  const mime = contentType.split(";")[0].trim().toLowerCase();
  if (!mime) return true;
  if (mime.startsWith("text/")) return true;
  if (
    mime === "application/json" ||
    mime.endsWith("+json") ||
    mime === "application/xml" ||
    mime.endsWith("+xml") ||
    mime === "application/javascript" ||
    mime === "application/x-javascript" ||
    mime === "application/x-www-form-urlencoded" ||
    mime === "application/graphql"
  ) {
    return true;
  }
  return false;
};

const bytesToLatin1 = (bytes: Uint8Array): string => {
  let out = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    out += String.fromCharCode(...slice);
  }
  return out;
};

const latin1ToBytes = (str: string): Uint8Array => {
  const bytes = new Uint8Array(str.length);
  for (let i = 0; i < str.length; i += 1) {
    bytes[i] = str.charCodeAt(i) & 0xff;
  }
  return bytes;
};

export const scrubVaultBytes = (
  bytes: Uint8Array,
  patterns: string[],
  contentType: string | null,
): Uint8Array => {
  if (bytes.length === 0 || patterns.length === 0) return bytes;
  if (isTextLikeContentType(contentType)) {
    const decoded = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    const scrubbed = redactVaultString(decoded, patterns);
    if (scrubbed === decoded) return bytes;
    return new TextEncoder().encode(scrubbed);
  }
  // Even for binary payloads, inspect raw bytes so a server cannot bypass scrubbing
  // by sending Content-Type: application/octet-stream.
  const latin1 = bytesToLatin1(bytes);
  const scrubbed = redactVaultString(latin1, patterns);
  if (scrubbed === latin1) return bytes;
  return latin1ToBytes(scrubbed);
};

const sanitizeAuditPath = (rawPathname: string, patterns: string[]): string => {
  const maskedBot = rawPathname.replace(
    /\/bot[^/]+(?=\/|$)/g,
    "/bot[redacted]",
  );
  const scrubbed = redactVaultString(maskedBot, patterns);
  return scrubbed.length <= 160 ? scrubbed : `${scrubbed.slice(0, 159)}…`;
};

const safeDecodeComponent = (raw: string, plusAsSpace = false): string => {
  const normalized = plusAsSpace ? raw.replace(/\+/g, " ") : raw;
  try {
    return decodeURIComponent(normalized);
  } catch {
    return normalized;
  }
};

const extractInspectableBodyText = (
  body: BodyInit,
  contentType: string | null,
): { text: string; isStringLike: boolean } | null => {
  const mime = (contentType ?? "").split(";")[0].trim().toLowerCase();
  if (mime && !isTextLikeContentType(contentType)) {
    return null;
  }
  if (typeof body === "string") {
    if (new TextEncoder().encode(body).byteLength > MAX_BODY_INSPECT_BYTES) {
      return null;
    }
    return { text: body, isStringLike: true };
  }
  if (body instanceof URLSearchParams) {
    const str = body.toString();
    if (new TextEncoder().encode(str).byteLength > MAX_BODY_INSPECT_BYTES) {
      return null;
    }
    return { text: str, isStringLike: true };
  }
  let bytes: Uint8Array | null = null;
  if (body instanceof ArrayBuffer) {
    bytes = new Uint8Array(body);
  } else if (ArrayBuffer.isView(body)) {
    bytes = new Uint8Array(body.buffer, body.byteOffset, body.byteLength);
  }
  if (!bytes || bytes.byteLength > MAX_BODY_INSPECT_BYTES) {
    return null;
  }
  if (!mime) {
    const sampleLen = Math.min(bytes.byteLength, 512);
    for (let i = 0; i < sampleLen; i += 1) {
      if (bytes[i] === 0) return null;
    }
  }
  return {
    text: new TextDecoder("utf-8", { fatal: false }).decode(bytes),
    isStringLike: false,
  };
};

const normalizeHeaderEntries = (
  raw: VaultProxyRequestInput["headers"],
): Array<[string, string]> => {
  if (!raw) return [];
  if (Array.isArray(raw)) {
    return raw
      .filter(
        (pair): pair is [string, string] =>
          Array.isArray(pair) &&
          typeof pair[0] === "string" &&
          typeof pair[1] === "string",
      )
      .map(([k, v]) => [k.trim(), v]);
  }
  return Object.entries(raw).map(([k, v]) => [k.trim(), String(v)]);
};

export const executeVaultProxyRequest = async (input: {
  request: VaultProxyRequestInput;
  vaultSecrets: DecryptedVaultSecret[];
  baseFetch?: typeof fetch;
}): Promise<VaultProxyResult> => {
  const baseFetch = input.baseFetch ?? globalThis.fetch;
  const allPatterns = buildVaultRedactionPatterns(input.vaultSecrets);

  const method = (
    input.request.method?.trim() ||
    (input.request.body != null ? "POST" : "GET")
  ).toUpperCase();
  if (!ALLOWED_METHODS.has(method)) {
    return {
      ok: false,
      status: 400,
      code: "invalid_request",
      method,
      error: `HTTP method "${method}" is not allowed.`,
    };
  }

  const rawUrl = (input.request.url ?? "").trim();
  if (!rawUrl) {
    return {
      ok: false,
      status: 400,
      code: "invalid_request",
      method,
      error: "Target URL is required.",
    };
  }

  // Parse URL safely (encode any {{...}} only for URL parsing if needed; URL accepts them in query/path).
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return {
      ok: false,
      status: 400,
      code: "invalid_request",
      method,
      error: `Invalid target URL: "${rawUrl}"`,
    };
  }

  if (parsed.protocol !== "https:") {
    return {
      ok: false,
      status: 400,
      code: "invalid_request",
      method,
      host: parsed.hostname.toLowerCase(),
      error: `Vault proxy requires an https:// URL (got "${parsed.protocol}").`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      status: 400,
      code: "invalid_request",
      method,
      host: parsed.hostname.toLowerCase(),
      error:
        "URLs with embedded userinfo are not allowed; use an Authorization header with {{base64:...}} instead.",
    };
  }

  const targetHost = parsed.hostname.toLowerCase().replace(/\.$/, "");
  const auditPath = sanitizeAuditPath(parsed.pathname || "/", allPatterns);

  if (isBlockedPrivateHost(targetHost)) {
    return {
      ok: false,
      status: 403,
      code: "blocked_host",
      method,
      host: targetHost,
      path: auditPath,
      error: `Host "${targetHost}" is a private or local host and cannot be accessed through Vault proxy.`,
    };
  }

  const secretByLower = new Map(
    input.vaultSecrets.map((s) => [s.name.toLowerCase(), s]),
  );
  const availableNames = input.vaultSecrets.map((s) => s.name);
  const secretsUsed = new Set<string>();

  const resolveSingleSecret = (
    requestedName: string,
    options: { disallowWhitespace?: boolean; allowNewlines?: boolean } = {},
  ): { ok: true; value: string } | VaultProxyBlockedError => {
    const cleanName = requestedName.trim();
    const matched = secretByLower.get(cleanName.toLowerCase());
    if (!matched) {
      const hint =
        availableNames.length > 0
          ? ` Available Vault secrets: ${availableNames.join(", ")}.`
          : " This project has no Vault secrets yet.";
      return {
        ok: false,
        status: 400,
        code: "missing_secret",
        method,
        host: targetHost,
        path: auditPath,
        secretName: cleanName,
        error: `Vault secret "${cleanName}" was not found.${hint}`,
      };
    }

    const allowedHosts = matched.hosts
      .map((h) => h.trim())
      .filter((h) => h.length > 0);
    if (allowedHosts.length === 0) {
      return {
        ok: false,
        status: 403,
        code: "host_not_allowed",
        method,
        host: targetHost,
        path: auditPath,
        secretName: matched.name,
        allowedHosts: [],
        error: `Vault secret "${matched.name}" has no allowed hosts configured. Add "${targetHost}" to its allowed hosts in the Vault tab.`,
      };
    }

    if (!allowedHosts.some((p) => hostMatchesVaultPattern(targetHost, p))) {
      return {
        ok: false,
        status: 403,
        code: "host_not_allowed",
        method,
        host: targetHost,
        path: auditPath,
        secretName: matched.name,
        allowedHosts,
        error: `Host "${targetHost}" is not allowed for Vault secret "${matched.name}" (allowed: ${allowedHosts.join(", ")}).`,
      };
    }

    if (!options.allowNewlines && /[\r\n]/.test(matched.value)) {
      return {
        ok: false,
        status: 400,
        code: "invalid_request",
        method,
        host: targetHost,
        path: auditPath,
        secretName: matched.name,
        error: `Vault secret "${matched.name}" contains newline characters and cannot be injected into an HTTP header or URL.`,
      };
    }

    if (options.disallowWhitespace && /\s/.test(matched.value)) {
      return {
        ok: false,
        status: 400,
        code: "invalid_request",
        method,
        host: targetHost,
        path: auditPath,
        secretName: matched.name,
        error: `Vault secret "${matched.name}" contains whitespace and cannot be injected into a URL path.`,
      };
    }

    secretsUsed.add(matched.name);
    return { ok: true, value: matched.value };
  };

  const resolvePlaceholder = (
    expr: string,
    options: { urlEncode?: boolean; allowNewlines?: boolean } = {},
  ): { ok: true; value: string } | VaultProxyBlockedError => {
    const trimmed = expr.trim();
    const secretOpts = { allowNewlines: options.allowNewlines };
    if (/^base64:/i.test(trimmed)) {
      const spec = trimmed.slice(7);
      const colonIdx = spec.indexOf(":");
      let rawPayload = "";
      if (colonIdx === -1) {
        const res = resolveSingleSecret(spec, secretOpts);
        if (!res.ok) return res;
        rawPayload = res.value;
      } else {
        const left = spec.slice(0, colonIdx);
        const right = spec.slice(colonIdx + 1);
        const leftIsSecret = Boolean(
          left.trim() && secretByLower.has(left.trim().toLowerCase()),
        );
        const rightIsSecret = Boolean(
          right.trim() && secretByLower.has(right.trim().toLowerCase()),
        );

        if (!leftIsSecret && !rightIsSecret) {
          const missingCandidate = right.trim() || left.trim();
          return resolveSingleSecret(missingCandidate, secretOpts);
        }

        let resolvedLeft = left;
        if (leftIsSecret) {
          const res = resolveSingleSecret(left, secretOpts);
          if (!res.ok) return res;
          resolvedLeft = res.value;
        }
        let resolvedRight = right;
        if (rightIsSecret) {
          const res = resolveSingleSecret(right, secretOpts);
          if (!res.ok) return res;
          resolvedRight = res.value;
        }
        rawPayload = `${resolvedLeft}:${resolvedRight}`;
      }
      const encoded = toBase64(rawPayload);
      return {
        ok: true,
        value: options.urlEncode ? encodeURIComponent(encoded) : encoded,
      };
    }

    const res = resolveSingleSecret(trimmed, secretOpts);
    if (!res.ok) return res;
    return {
      ok: true,
      value: options.urlEncode ? encodeURIComponent(res.value) : res.value,
    };
  };

  const substituteText = (
    text: string,
    options: { urlEncode?: boolean; allowNewlines?: boolean } = {},
  ): { ok: true; value: string } | VaultProxyBlockedError => {
    if (!text.includes("{{")) return { ok: true, value: text };
    let out = "";
    let lastIdx = 0;
    const re = new RegExp(PLACEHOLDER_RE_SOURCE, "g");
    let match: RegExpExecArray | null;
    while ((match = re.exec(text)) !== null) {
      out += text.slice(lastIdx, match.index);
      const resolved = resolvePlaceholder(match[1], options);
      if (!resolved.ok) return resolved;
      out += resolved.value;
      lastIdx = match.index + match[0].length;
    }
    out += text.slice(lastIdx);
    return { ok: true, value: out };
  };

  // 1. Substitute Telegram-style /bot{{SECRET}}/ path token only (arbitrary paths untouched).
  let decodedPath = parsed.pathname;
  try {
    decodedPath = decodeURIComponent(parsed.pathname);
  } catch {
    // Keep original pathname if percent-encoding is malformed
  }
  let finalPath = parsed.pathname;
  if (decodedPath.includes("/bot{{")) {
    let outPath = "";
    let lastIdx = 0;
    const botRe = new RegExp(TELEGRAM_BOT_PATH_RE_SOURCE, "g");
    let match: RegExpExecArray | null;
    while ((match = botRe.exec(decodedPath)) !== null) {
      outPath += decodedPath.slice(lastIdx, match.index);
      const res = resolveSingleSecret(match[1], { disallowWhitespace: true });
      if (!res.ok) return res;
      outPath += `/bot${res.value}`;
      lastIdx = match.index + match[0].length;
    }
    outPath += decodedPath.slice(lastIdx);
    finalPath = outPath;
  }

  // 2. Substitute auth-shaped query parameters only (non-auth query params untouched).
  const rawSearch = parsed.search.startsWith("?")
    ? parsed.search.slice(1)
    : parsed.search;
  let finalSearch = rawSearch;
  if (rawSearch) {
    const parts = rawSearch.split("&");
    const outParts: string[] = [];
    for (const part of parts) {
      const eqIdx = part.indexOf("=");
      if (eqIdx === -1) {
        outParts.push(part);
        continue;
      }
      const rawKey = part.slice(0, eqIdx);
      const rawVal = part.slice(eqIdx + 1);
      let decodedKey = rawKey.toLowerCase();
      let decodedVal = rawVal;
      try {
        decodedKey = decodeURIComponent(rawKey).toLowerCase();
      } catch {
        // Keep raw key
      }
      try {
        decodedVal = decodeURIComponent(rawVal);
      } catch {
        // Keep raw value
      }
      if (
        !ALLOWED_URL_QUERY_PARAMS.has(decodedKey) ||
        !decodedVal.includes("{{")
      ) {
        outParts.push(part);
        continue;
      }
      const sub = substituteText(decodedVal, { urlEncode: true });
      if (!sub.ok) return sub;
      outParts.push(`${rawKey}=${sub.value}`);
    }
    finalSearch = outParts.join("&");
  }

  const finalUrl = `${parsed.origin}${finalPath}${finalSearch ? `?${finalSearch}` : ""}`;

  // 3. Substitute headers (reject blocked hop-by-hop / internal headers).
  const outgoingHeaders = new Headers();
  for (const [rawKey, rawVal] of normalizeHeaderEntries(input.request.headers)) {
    const lowerKey = rawKey.toLowerCase();
    if (
      !lowerKey ||
      BLOCKED_REQUEST_HEADERS.has(lowerKey) ||
      lowerKey.startsWith("x-declare-")
    ) {
      continue;
    }
    const sub = substituteText(rawVal);
    if (!sub.ok) return sub;
    outgoingHeaders.append(rawKey, sub.value);
  }

  if (input.request.contentType && !outgoingHeaders.has("content-type")) {
    outgoingHeaders.set("content-type", input.request.contentType);
  }
  if (!outgoingHeaders.has("user-agent")) {
    outgoingHeaders.set("user-agent", "declare-vault-proxy/1.0");
  }

  // 4. Substitute strictly top-level auth-shaped JSON / form-urlencoded body fields.
  const hasBody =
    method !== "GET" && method !== "HEAD" && input.request.body != null;
  let outgoingBody: BodyInit | null = hasBody ? input.request.body! : null;
  let outgoingBodyText: string | null = null;
  let isFormUrlEncoded = false;

  if (hasBody) {
    const effectiveContentType =
      outgoingHeaders.get("content-type") ?? input.request.contentType ?? null;
    const bodyMime = (effectiveContentType ?? "")
      .split(";")[0]
      .trim()
      .toLowerCase();
    const extracted = extractInspectableBodyText(
      input.request.body!,
      effectiveContentType,
    );
    if (extracted) {
      outgoingBodyText = extracted.text;
      const trimmedBody = outgoingBodyText.trim();
      const isJsonBody =
        bodyMime === "application/json" ||
        bodyMime.endsWith("+json") ||
        ((bodyMime === "" || bodyMime === "text/plain") &&
          trimmedBody.startsWith("{") &&
          trimmedBody.endsWith("}"));
      isFormUrlEncoded =
        !isJsonBody &&
        (bodyMime === "application/x-www-form-urlencoded" ||
          input.request.body instanceof URLSearchParams);

      if (isJsonBody) {
        let parsedBody: unknown = null;
        try {
          parsedBody = JSON.parse(outgoingBodyText);
        } catch {
          parsedBody = null;
        }
        if (
          typeof parsedBody === "object" &&
          parsedBody !== null &&
          !Array.isArray(parsedBody)
        ) {
          const obj = parsedBody as Record<string, unknown>;
          let bodyMutated = false;
          for (const [key, val] of Object.entries(obj)) {
            if (
              typeof val === "string" &&
              ALLOWED_BODY_AUTH_FIELDS.has(key.toLowerCase()) &&
              val.includes("{{") &&
              PURE_CREDENTIAL_VALUE_RE.test(val)
            ) {
              const sub = substituteText(val, { allowNewlines: true });
              if (!sub.ok) return sub;
              obj[key] = sub.value;
              bodyMutated = true;
            }
          }
          if (bodyMutated) {
            const serialized = JSON.stringify(obj);
            outgoingBodyText = serialized;
            outgoingBody = extracted.isStringLike
              ? serialized
              : new TextEncoder().encode(serialized);
          }
        }
      } else if (isFormUrlEncoded && outgoingBodyText) {
        const parts = outgoingBodyText.split("&");
        const outParts: string[] = [];
        let bodyMutated = false;
        for (const part of parts) {
          const eqIdx = part.indexOf("=");
          if (eqIdx === -1) {
            outParts.push(part);
            continue;
          }
          const rawKey = part.slice(0, eqIdx);
          const rawVal = part.slice(eqIdx + 1);
          const decodedKey = safeDecodeComponent(rawKey, true).toLowerCase();
          const decodedVal = safeDecodeComponent(rawVal, true);
          if (
            !ALLOWED_BODY_AUTH_FIELDS.has(decodedKey) ||
            !decodedVal.includes("{{") ||
            !PURE_CREDENTIAL_VALUE_RE.test(decodedVal)
          ) {
            outParts.push(part);
            continue;
          }
          const sub = substituteText(decodedVal, {
            urlEncode: true,
            allowNewlines: true,
          });
          if (!sub.ok) return sub;
          outParts.push(`${rawKey}=${sub.value}`);
          bodyMutated = true;
        }
        if (bodyMutated) {
          const serialized = outParts.join("&");
          outgoingBodyText = serialized;
          outgoingBody = extracted.isStringLike
            ? serialized
            : new TextEncoder().encode(serialized);
        }
      }
    }
  }

  // 5. Scan final URL and body for any remaining unsubstituted known Vault placeholders.
  const findKnownSecretPlaceholders = (text: string): string[] => {
    if (!text.includes("{{")) return [];
    const found: string[] = [];
    for (const match of text.matchAll(new RegExp(PLACEHOLDER_RE_SOURCE, "g"))) {
      const trimmed = match[1].trim();
      if (/^base64:/i.test(trimmed)) {
        const spec = trimmed.slice(7);
        const colonIdx = spec.indexOf(":");
        if (colonIdx === -1) {
          const matched = secretByLower.get(spec.trim().toLowerCase());
          if (matched) found.push(matched.name);
        } else {
          for (const side of [spec.slice(0, colonIdx), spec.slice(colonIdx + 1)]) {
            const clean = side.trim().toLowerCase();
            if (!clean) continue;
            const matched = secretByLower.get(clean);
            if (matched) found.push(matched.name);
          }
        }
      } else {
        const matched = secretByLower.get(trimmed.toLowerCase());
        if (matched) found.push(matched.name);
      }
    }
    return found;
  };

  const unsubstitutedSet = new Set<string>();
  const unsubstitutedLocationSet = new Set<string>();
  const recordUnsubstituted = (names: string[], location: string) => {
    if (names.length === 0) return;
    unsubstitutedLocationSet.add(location);
    for (const name of names) {
      unsubstitutedSet.add(name);
    }
  };

  recordUnsubstituted(
    findKnownSecretPlaceholders(safeDecodeComponent(finalPath)),
    "URL path",
  );
  if (finalSearch) {
    for (const part of finalSearch.split("&")) {
      const eqIdx = part.indexOf("=");
      const rawVal = eqIdx === -1 ? part : part.slice(eqIdx + 1);
      recordUnsubstituted(
        findKnownSecretPlaceholders(safeDecodeComponent(rawVal)),
        "non-auth query parameter",
      );
    }
  }
  if (outgoingBodyText !== null) {
    if (isFormUrlEncoded) {
      for (const part of outgoingBodyText.split("&")) {
        const eqIdx = part.indexOf("=");
        const rawVal = eqIdx === -1 ? part : part.slice(eqIdx + 1);
        recordUnsubstituted(
          findKnownSecretPlaceholders(safeDecodeComponent(rawVal, true)),
          "request body",
        );
      }
    } else {
      recordUnsubstituted(
        findKnownSecretPlaceholders(outgoingBodyText),
        "request body",
      );
    }
  }

  const unsubstitutedPlaceholders = Array.from(unsubstitutedSet);
  const unsubstitutedLocations = Array.from(unsubstitutedLocationSet);

  if (secretsUsed.size === 0) {
    return {
      ok: false,
      status: 400,
      code: "invalid_request",
      method,
      host: targetHost,
      path: auditPath,
      error:
        unsubstitutedPlaceholders.length > 0
          ? `Found unsubstituted Vault placeholder(s) (${unsubstitutedPlaceholders.map((n) => `{{${n}}}`).join(", ")}) in ${unsubstitutedLocations.join(", ")}, which is not an allowed substitution position. Vault proxy only substitutes {{SECRET_NAME}} in HTTP headers, auth query parameters (e.g. token, api_key), /bot{{SECRET}}/ paths, and top-level auth JSON/form fields (e.g. token, _token, api_key, secret).`
          : "No {{SECRET_NAME}} placeholder was substituted in request headers, auth query parameters, or top-level auth body fields. Vault proxy only forwards requests that authenticate with a project Vault secret.",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), PROXY_TIMEOUT_MS);

  try {
    const upstreamRes = await baseFetch(finalUrl, {
      method,
      headers: outgoingHeaders,
      ...(hasBody && outgoingBody != null ? { body: outgoingBody } : {}),
      redirect: "manual",
      signal: controller.signal,
    });

    const rawBytes = new Uint8Array(await upstreamRes.arrayBuffer());
    const contentType = upstreamRes.headers.get("content-type");
    const scrubbedBody = scrubVaultBytes(rawBytes, allPatterns, contentType);

    const scrubbedHeaders: Array<[string, string]> = [];
    upstreamRes.headers.forEach((val, key) => {
      if (SKIPPED_RESPONSE_HEADERS.has(key.toLowerCase())) return;
      scrubbedHeaders.push([key, redactVaultString(val, allPatterns)]);
    });

    return {
      ok: true,
      status: upstreamRes.status,
      statusText: upstreamRes.statusText,
      headers: scrubbedHeaders,
      body: scrubbedBody,
      contentType,
      host: targetHost,
      path: auditPath,
      method,
      secretsUsed: Array.from(secretsUsed),
      unsubstitutedPlaceholders,
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: 502,
      code: "upstream_error",
      method,
      host: targetHost,
      path: auditPath,
      error: `Upstream request to ${targetHost} failed: ${redactVaultString(rawMsg, allPatterns)}`,
    };
  } finally {
    clearTimeout(timer);
  }
};
