import { builtinUnaryFields, interpret, parse, tokenize } from "@uri/safescript";
import type { Env } from "../types";
import {
  detectWidgetPayloadError,
  extractDocumentWidgetCodes,
  normalizeWidgetData,
  parseWidgetBlock,
  parseWidgetDirectives,
  resolveWidgetRange,
  type WidgetAppliedRange,
  type WidgetMetricData,
  type WidgetRangeInput,
  type WidgetResolvedRange,
} from "../../src/lib/widgetSpec";
import {
  BLOCKED_REQUEST_HEADERS,
  hostAllowed as vaultHostAllowed,
  isBlockedPrivateHost,
  MAX_BODY_INSPECT_BYTES,
  normalizeHost,
  redactString,
  scrubBytes,
  substituteSentinelRequest,
  type SentinelSecret,
} from "@uriv/vault";
import { sha256Hex } from "./crypto";
import { resolveVaultSecretsWithOAuthRefresh } from "./oauth";
import {
  createSecretGuardedRegistry,
  createSecretSentinelBindings,
  formatDisallowedSecretHostError,
  normalizeBasicAuthSentinelHeader,
  scrubUnknownDeep,
  scrubWithPatterns,
  SENTINEL_PREFIX,
  verifySafescriptSecretPolicy,
  verifySafescriptSignatureStatic,
  type VaultSecretInput,
} from "./safescriptVault";
import { getLatestDocVersion } from "./store";

const MAX_HTTP_CALLS = 6;
const HTTP_TIMEOUT_MS = 15_000;
const ALLOWED_METHODS = new Set(["GET", "POST"]);

export class WidgetExecutionError extends Error {
  readonly codeHash: string;
  readonly widgetTitle: string | null;

  constructor(
    message: string,
    meta: { codeHash: string; widgetTitle: string | null },
  ) {
    super(message);
    this.name = "WidgetExecutionError";
    this.codeHash = meta.codeHash;
    this.widgetTitle = meta.widgetTitle;
  }
}

export const scrubSecretsFromString = (
  text: string,
  secretValues: string[],
): string => {
  const patterns = new Set<string>();
  for (const val of secretValues) {
    if (!val || val.length < 4) continue;
    patterns.add(val);
    const encoded = encodeURIComponent(val);
    if (encoded !== val && encoded.length >= 4) {
      patterns.add(encoded);
    }
  }
  if (patterns.size === 0) return text;
  const sorted = [...patterns].sort((a, b) => b.length - a.length);
  return scrubWithPatterns(text, sorted);
};

const scrubWidgetData = (
  data: WidgetMetricData,
  secretValues: string[],
): WidgetMetricData => {
  if (secretValues.length === 0) return data;
  const scrub = (s: string | null | undefined): string | null | undefined =>
    typeof s === "string" ? scrubSecretsFromString(s, secretValues) : s;

  let scrubbedFacts = data.facts;
  if (data.facts && typeof data.facts === "object") {
    const nextFacts: Record<string, number> = {};
    for (const [k, v] of Object.entries(data.facts)) {
      nextFacts[scrubSecretsFromString(k, secretValues)] = v;
    }
    scrubbedFacts = nextFacts;
  }

  return {
    ...data,
    title: typeof data.title === "string" ? scrubSecretsFromString(data.title, secretValues) : undefined,
    value: scrubSecretsFromString(data.value, secretValues),
    delta: scrub(data.delta) ?? null,
    subtitle: scrub(data.subtitle) ?? null,
    link: scrub(data.link) ?? null,
    linkLabel: scrub(data.linkLabel) ?? null,
    targetLabel: scrub(data.targetLabel) ?? null,
    unit: scrub(data.unit) ?? null,
    ...(scrubbedFacts ? { facts: scrubbedFacts } : {}),
    series: data.series?.map((pt) => ({
      ...pt,
      label: scrubSecretsFromString(pt.label, secretValues),
      delta: pt.delta ? scrubSecretsFromString(pt.delta, secretValues) : pt.delta,
    })),
    lines: data.lines?.map((line) => ({
      ...line,
      label: scrubSecretsFromString(line.label, secretValues),
      series: line.series.map((pt) => ({
        ...pt,
        label: scrubSecretsFromString(pt.label, secretValues),
        delta: pt.delta ? scrubSecretsFromString(pt.delta, secretValues) : pt.delta,
      })),
    })),
    ...(data.columns
      ? {
          columns: data.columns.map((col) => ({
            ...col,
            label: scrubSecretsFromString(col.label, secretValues),
            unit: col.unit ? scrubSecretsFromString(col.unit, secretValues) : col.unit,
          })),
        }
      : {}),
    ...(data.rows
      ? {
          rows: data.rows.map((row) => {
            const next: typeof row = {};
            for (const [k, v] of Object.entries(row)) {
              next[k] =
                typeof v === "string"
                  ? scrubSecretsFromString(v, secretValues)
                  : v;
            }
            return next;
          }),
        }
      : {}),
  };
};

const scrubUpstreamResponse = async (
  res: Response,
  redactionPatterns: ReadonlyArray<string>,
): Promise<Response> => {
  if (redactionPatterns.length === 0) return res;
  const rawBytes = new Uint8Array(await res.arrayBuffer());
  const contentType = res.headers.get("content-type");
  const scrubbedBytes = scrubBytes(
    rawBytes,
    redactionPatterns,
    contentType,
    "[redacted]",
  );
  const scrubbedHeaders = new Headers();
  res.headers.forEach((val, key) => {
    const lower = key.toLowerCase();
    if (lower === "content-length" || lower === "content-encoding") return;
    scrubbedHeaders.append(
      key,
      redactString(val, redactionPatterns, "[redacted]"),
    );
  });
  const isNullBodyStatus =
    res.status === 204 || res.status === 205 || res.status === 304;
  return new Response(isNullBodyStatus ? null : new Uint8Array(scrubbedBytes), {
    status: res.status,
    statusText: res.statusText,
    headers: scrubbedHeaders,
  });
};

export const createGuardedWidgetFetch = (options: {
  allowedHosts?: string[] | null; // optional legacy host allowlist beyond per-secret enforcement
  secretsByPlaceholder?: ReadonlyMap<string, SentinelSecret>;
  getRedactionPatterns?: () => string[];
  baseFetch?: typeof fetch;
}): typeof fetch => {
  const baseFetch = options.baseFetch ?? globalThis.fetch;
  const secretsByPlaceholder = options.secretsByPlaceholder;
  const secretByName = new Map<string, SentinelSecret>();
  if (secretsByPlaceholder) {
    for (const secret of secretsByPlaceholder.values()) {
      secretByName.set(secret.name, secret);
    }
  }
  let callCount = 0;

  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    callCount += 1;
    if (callCount > MAX_HTTP_CALLS) {
      throw new Error(`Widget exceeded maximum of ${MAX_HTTP_CALLS} HTTP requests.`);
    }

    const urlStr =
      input instanceof URL
        ? input.toString()
        : typeof input === "string"
          ? input
          : input.url;

    let parsed: URL;
    try {
      parsed = new URL(urlStr);
    } catch {
      throw new Error(`Invalid widget URL: ${urlStr}`);
    }

    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error(`Blocked protocol in widget fetch: ${parsed.protocol}`);
    }

    if (parsed.username || parsed.password) {
      throw new Error("URLs with embedded credentials are not allowed in widgets.");
    }

    const host = normalizeHost(parsed.hostname);
    if (isBlockedPrivateHost(host)) {
      throw new Error(`Host "${host}" is not allowed in widgets.`);
    }

    if (
      options.allowedHosts &&
      options.allowedHosts.length > 0 &&
      !vaultHostAllowed(host, options.allowedHosts)
    ) {
      throw new Error(
        `Host "${host}" is not in the Vault secret's allowed hosts (${options.allowedHosts.join(", ")}).`,
      );
    }

    const method = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (!ALLOWED_METHODS.has(method)) {
      throw new Error(`HTTP method "${method}" is not allowed in read-only widgets.`);
    }

    const incomingHeaders = new Headers(init?.headers);
    const rawHeaderEntries: Array<[string, string]> = [];
    const sentinelHeaderNames = new Set<string>();
    let hasUserAgent = false;
    let contentType: string | null = null;

    incomingHeaders.forEach((rawVal, rawKey) => {
      const lowerKey = rawKey.toLowerCase();
      if (
        !lowerKey ||
        BLOCKED_REQUEST_HEADERS.has(lowerKey) ||
        lowerKey.startsWith("x-declare-")
      ) {
        return;
      }
      if (lowerKey === "user-agent") hasUserAgent = true;
      if (lowerKey === "content-type" && contentType === null) {
        contentType = rawVal;
      }
      const normalizedVal =
        lowerKey === "authorization" && secretsByPlaceholder && secretsByPlaceholder.size > 0
          ? normalizeBasicAuthSentinelHeader(rawVal, SENTINEL_PREFIX)
          : rawVal;
      if (
        secretsByPlaceholder &&
        secretsByPlaceholder.size > 0 &&
        (normalizedVal.includes(SENTINEL_PREFIX) ||
          (lowerKey === "authorization" && normalizedVal !== rawVal))
      ) {
        sentinelHeaderNames.add(lowerKey);
      } else if (
        lowerKey === "authorization" &&
        secretsByPlaceholder &&
        secretsByPlaceholder.size > 0
      ) {
        const basicMatch = normalizedVal.match(/^Basic\s+([A-Za-z0-9+/=]+)$/i);
        if (basicMatch) {
          try {
            if (atob(basicMatch[1]).includes(SENTINEL_PREFIX)) {
              sentinelHeaderNames.add(lowerKey);
            }
          } catch {
            // ignore malformed base64
          }
        }
      }
      rawHeaderEntries.push([rawKey, normalizedVal]);
    });

    if (!hasUserAgent) {
      rawHeaderEntries.push(["User-Agent", "declare-widget/1.0"]);
    }

    const rawBody = init?.body ?? null;
    let finalUrl = `${parsed.origin}${parsed.pathname}${parsed.search}`;
    let finalBody: BodyInit | null = method === "GET" ? null : rawBody;
    const outgoingHeaders = new Headers();
    const usedSecretEntries: SentinelSecret[] = [];

    if (secretsByPlaceholder && secretsByPlaceholder.size > 0) {
      if (rawBody !== null && method !== "GET") {
        if (typeof rawBody === "string") {
          if (
            rawBody.includes(SENTINEL_PREFIX) &&
            new TextEncoder().encode(rawBody).byteLength > MAX_BODY_INSPECT_BYTES
          ) {
            throw new Error(
              "Request body exceeds maximum size for Vault secret inspection.",
            );
          }
        } else if (
          !(rawBody instanceof URLSearchParams) &&
          !(rawBody instanceof ArrayBuffer) &&
          !ArrayBuffer.isView(rawBody)
        ) {
          throw new Error(
            "Unsupported request body type for Vault secret substitution.",
          );
        }
      }

      const sub = substituteSentinelRequest({
        targetHost: host,
        url: finalUrl,
        method,
        headers: rawHeaderEntries,
        body:
          typeof rawBody === "string" ||
          rawBody instanceof URLSearchParams ||
          rawBody instanceof ArrayBuffer ||
          ArrayBuffer.isView(rawBody)
            ? rawBody
            : null,
        contentType,
        secretsByPlaceholder,
        placeholderPrefix: SENTINEL_PREFIX,
      });

      if (!sub.ok) {
        if (sub.code === "host_not_allowed") {
          throw new Error(
            formatDisallowedSecretHostError(
              host,
              sub.secretName ?? "unknown",
              sub.allowedHosts ?? [],
            ),
          );
        }
        throw new Error(sub.error);
      }

      if (sub.unsubstitutedPlaceholders.length > 0) {
        throw new Error(
          `Vault secret(s) (${sub.unsubstitutedPlaceholders.join(", ")}) cannot be sent in ${sub.unsubstitutedLocations.join(", ")}. Only HTTP headers, auth query parameters, /bot paths, and top-level auth body fields are permitted.`,
        );
      }

      if (typeof sub.body === "string" && sub.body.includes(SENTINEL_PREFIX)) {
        for (const [placeholder, secret] of secretsByPlaceholder) {
          if (sub.body.includes(placeholder)) {
            throw new Error(
              `Vault secret "${secret.name}" cannot be sent in a non-auth or multipart request body.`,
            );
          }
        }
      }

      finalUrl = sub.url;
      finalBody = sub.hasBody && sub.body != null ? (sub.body as BodyInit) : null;
      for (const [k, v] of sub.headers) {
        if (sub.bodyMutated && k.toLowerCase() === "content-length") continue;
        outgoingHeaders.append(k, v);
      }
      for (const name of sub.secretsUsed) {
        const entry = secretByName.get(name);
        if (entry) usedSecretEntries.push(entry);
      }
    } else {
      for (const [k, v] of rawHeaderEntries) {
        outgoingHeaders.append(k, v);
      }
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
    try {
      const res = await baseFetch(finalUrl, {
        method,
        headers: outgoingHeaders,
        ...(finalBody !== null ? { body: finalBody } : {}),
        redirect: "manual",
        signal: controller.signal,
      });

      const redactionPatterns = options.getRedactionPatterns?.() ?? [];

      // Follow at most 1 safe redirect while re-checking per-secret hosts and stripping secret/auth headers cross-host
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (location) {
          const nextUrl = new URL(location, parsed);
          if (nextUrl.protocol !== "https:" && nextUrl.protocol !== "http:") {
            throw new Error(`Redirect to blocked protocol "${nextUrl.protocol}".`);
          }
          if (nextUrl.username || nextUrl.password) {
            throw new Error("Redirect to URL with embedded credentials is not allowed.");
          }
          const nextHost = normalizeHost(nextUrl.hostname);
          if (isBlockedPrivateHost(nextHost)) {
            throw new Error(`Redirect to blocked host "${nextHost}".`);
          }
          if (
            options.allowedHosts &&
            options.allowedHosts.length > 0 &&
            !vaultHostAllowed(nextHost, options.allowedHosts)
          ) {
            throw new Error(`Redirect to disallowed host "${nextHost}".`);
          }
          const nextUrlStr = nextUrl.toString();
          for (const secret of usedSecretEntries) {
            if (
              secret.hosts.length === 0 ||
              !vaultHostAllowed(nextHost, secret.hosts)
            ) {
              throw new Error(
                `Redirect to disallowed host "${nextHost}" for Vault secret "${secret.name}".`,
              );
            }
            if (
              nextHost !== host &&
              secret.value.length >= 4 &&
              (nextUrlStr.includes(secret.value) ||
                nextUrlStr.includes(encodeURIComponent(secret.value)))
            ) {
              throw new Error(
                "Blocked redirect containing a Vault secret in the Location URL.",
              );
            }
          }
          const nextHeaders = new Headers(outgoingHeaders);
          if (nextHost !== host) {
            nextHeaders.delete("authorization");
            nextHeaders.delete("cookie");
            nextHeaders.delete("x-api-key");
            nextHeaders.delete("proxy-authorization");
            for (const headerName of sentinelHeaderNames) {
              nextHeaders.delete(headerName);
            }
          }
          const redirectRes = await baseFetch(nextUrlStr, {
            method: "GET",
            headers: nextHeaders,
            redirect: "error",
            signal: controller.signal,
          });
          return await scrubUpstreamResponse(redirectRes, redactionPatterns);
        }
      }
      return await scrubUpstreamResponse(res, redactionPatterns);
    } finally {
      clearTimeout(timer);
    }
  };
};

export const executeSafescriptWidget = async (input: {
  code: string;
  vaultSecrets: VaultSecretInput[];
  extraRedactionValues?: string[];
  range?: WidgetRangeInput;
  nowMs?: number;
  baseFetch?: typeof fetch;
}): Promise<WidgetMetricData> => {
  const normalizedCode = input.code.replace(/\r\n/g, "\n").trim();
  const directives = parseWidgetDirectives(normalizedCode);

  const tokens = tokenize(normalizedCode);
  if (tokens.some((t) => t.kind === "import")) {
    throw new Error("Widget scripts cannot use import statements.");
  }
  const program = parse(tokens, builtinUnaryFields);
  const entry = program.functions.find((f) => f.name === "main");
  if (!entry) {
    throw new Error('Widget script must define a "main" function.');
  }

  const secretByLower = new Map(
    input.vaultSecrets.map((s) => [s.name.toLowerCase(), s]),
  );

  const args: Record<string, unknown> = {};
  const boundSecretParams: Array<{ paramName: string; secret: VaultSecretInput }> = [];
  const missingSecrets: string[] = [];
  let usesServerRange = false;
  let resolvedRange: WidgetResolvedRange | null = null;

  for (const param of entry.params) {
    if (param.name === "range" && !directives.secrets[param.name]) {
      resolvedRange = resolveWidgetRange(
        input.range ??
          (directives.defaultRange
            ? { preset: directives.defaultRange }
            : undefined),
        input.nowMs,
      );
      args[param.name] = resolvedRange;
      usesServerRange = true;
      continue;
    }
    const requestedName = directives.secrets[param.name] ?? param.name;
    const matched = secretByLower.get(requestedName.toLowerCase());
    if (!matched) {
      missingSecrets.push(requestedName);
      continue;
    }
    boundSecretParams.push({ paramName: param.name, secret: matched });
  }

  if (missingSecrets.length > 0) {
    throw new Error(
      `Missing Vault secret${missingSecrets.length === 1 ? "" : "s"}: ${missingSecrets.join(", ")}. Add ${missingSecrets.length === 1 ? "it" : "them"} in the Vault tab.`,
    );
  }

  // Bind opaque per-execution sentinels instead of plaintext secrets so raw
  // secret values never enter the Safescript interpreter.
  const bindings = createSecretSentinelBindings(
    boundSecretParams,
    input.extraRedactionValues,
  );
  for (const [paramName, placeholder] of bindings.placeholderByParam) {
    args[paramName] = placeholder;
  }

  // Run Safescript static signature + per-secret host policy check before execution.
  const { secretsFlowingToHost } = verifySafescriptSecretPolicy({
    program,
    entryName: "main",
    secretByParam: bindings.secretByParam,
    contextLabel: "widget",
  });

  const guardedRegistry = createSecretGuardedRegistry({
    trackedSentinels: bindings.trackedSentinels,
    extraSentinelRedactions: bindings.extraSentinelRedactions,
    secretsFlowingToHost,
  });

  const guardedFetch = createGuardedWidgetFetch({
    secretsByPlaceholder: bindings.secretsByPlaceholder,
    getRedactionPatterns: bindings.getAllRedactionPatterns,
    baseFetch: input.baseFetch,
  });

  try {
    const rawOutput = await interpret(
      program,
      "main",
      args,
      { fetch: guardedFetch },
      guardedRegistry,
    );
    const allPatterns = bindings.getAllRedactionPatterns();
    // Scrub rawOutput BEFORE normalizeWidgetData so length truncation in normalizeWidgetData
    // (e.g. 28/32/48-char field caps) cannot slice a sentinel/secret in half before redaction.
    const scrubbedRawOutput = scrubUnknownDeep(rawOutput, allPatterns);
    const appliedRange: WidgetAppliedRange | null = resolvedRange
      ? {
          preset: resolvedRange.preset,
          from: resolvedRange.from,
          to: resolvedRange.to,
          days: resolvedRange.days,
        }
      : null;
    const normalized = normalizeWidgetData(scrubbedRawOutput, {
      ...directives,
      ...(usesServerRange
        ? {
            supportsServerRange: true,
            appliedRange,
            ranges: directives.ranges ?? ["7d", "30d", "90d"],
            defaultRange: directives.defaultRange ?? "30d",
          }
        : {}),
    });
    const scrubbed = scrubWidgetData(normalized, allPatterns);
    const payloadError = detectWidgetPayloadError(scrubbedRawOutput, scrubbed);
    if (payloadError) {
      throw new Error(scrubSecretsFromString(payloadError, allPatterns));
    }
    return scrubbed;
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    throw new Error(
      scrubSecretsFromString(rawMsg, bindings.getAllRedactionPatterns()),
    );
  }
};

export const runProjectDocumentWidget = async (
  env: Env,
  input: {
    projectId: string;
    code: string;
    range?: WidgetRangeInput;
    forceRefresh?: boolean;
  },
  baseFetch?: typeof fetch,
): Promise<WidgetMetricData> => {
  const normalizedCode = input.code.replace(/\r\n/g, "\n").trim();
  if (!normalizedCode) {
    throw new Error("Widget code is required.");
  }

  const latestDoc = await getLatestDocVersion(env.DB, input.projectId);
  if (!latestDoc) {
    throw new Error("Project has no document yet.");
  }

  const committedBlocks = extractDocumentWidgetCodes(latestDoc.content);
  if (!committedBlocks.includes(normalizedCode)) {
    throw new Error(
      "Only metric widgets committed to the latest project document can execute.",
    );
  }

  const directives = parseWidgetDirectives(normalizedCode);
  const now = Date.now();
  const defaultPreset = directives.defaultRange ?? "30d";
  const resolvedRange = directives.hasRangeParam
    ? resolveWidgetRange(input.range ?? { preset: defaultPreset }, now)
    : null;
  const isCustomRange = resolvedRange?.preset === "custom";
  const cacheSource =
    resolvedRange && resolvedRange.preset !== defaultPreset
      ? `${normalizedCode}\n::range=${resolvedRange.preset}`
      : normalizedCode;
  const codeHash = await sha256Hex(cacheSource);
  const ttlMs = directives.refreshMinutes * 60 * 1000;

  if (!input.forceRefresh && !isCustomRange) {
    const cached = await env.DB.prepare(
      "SELECT result_json, fetched_at FROM widget_cache WHERE project_id = ? AND code_hash = ? LIMIT 1",
    )
      .bind(input.projectId, codeHash)
      .first();
    if (cached) {
      const fetchedAt = Number((cached as Record<string, unknown>).fetched_at ?? 0);
      if (now - fetchedAt < ttlMs) {
        try {
          const parsed = JSON.parse(
            String((cached as Record<string, unknown>).result_json),
          ) as WidgetMetricData;
          if (!detectWidgetPayloadError(parsed, parsed)) {
            return { ...parsed, fetchedAt, cached: true };
          }
        } catch {
          // fall through to re-run
        }
      }
    }
  }

  const masterSecret = env.VAULT_ENCRYPTION_KEY || env.AUTH_SECRET || "";
  let result: WidgetMetricData;
  try {
    let vaultSecrets: VaultSecretInput[] = [];
    let extraRedactionValues: string[] = [];
    if (masterSecret) {
      const referencedNames = new Set(
        Object.values(directives.secrets).map((n) => n.toLowerCase()),
      );
      const resolved = await resolveVaultSecretsWithOAuthRefresh({
        db: env.DB,
        masterSecret,
        projectId: input.projectId,
        referencedNames,
        baseFetch,
      });
      if (!resolved.ok) {
        throw new Error(
          `OAuth token refresh failed for ${resolved.secretName}: ${resolved.error}`,
        );
      }
      vaultSecrets = resolved.vaultSecrets;
      extraRedactionValues = resolved.extraRedactionValues;
    }

    result = await executeSafescriptWidget({
      code: normalizedCode,
      vaultSecrets,
      extraRedactionValues,
      range: input.range,
      nowMs: now,
      baseFetch,
    });
  } catch (err) {
    throw new WidgetExecutionError(
      err instanceof Error ? err.message : String(err),
      { codeHash, widgetTitle: directives.title },
    );
  }

  const payload: WidgetMetricData = {
    ...result,
    fetchedAt: now,
    cached: false,
  };

  if (!isCustomRange) {
    await env.DB.prepare(
      `INSERT INTO widget_cache (project_id, code_hash, result_json, fetched_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(project_id, code_hash) DO UPDATE SET
         result_json = excluded.result_json,
         fetched_at = excluded.fetched_at`,
    )
      .bind(input.projectId, codeHash, JSON.stringify(payload), now)
      .run()
      .catch(() => undefined);
  }

  return payload;
};

/** Synchronously validate Safescript widget syntax and Vault secret references without executing HTTP calls. */
export const validateDocumentWidgetsStatic = (
  markdown: string,
  availableVaultSecretNames: string[],
): Array<{ title: string | null; error: string }> => {
  const knownLower = new Set(
    availableVaultSecretNames.map((n) => n.toLowerCase()),
  );
  const warnings: Array<{ title: string | null; error: string }> = [];

  for (const code of extractDocumentWidgetCodes(markdown)) {
    const parsedBlock = parseWidgetBlock(code);
    if (parsedBlock.kind === "static") continue;
    const title = parsedBlock.directives.title;
    try {
      const tokens = tokenize(parsedBlock.code);
      if (tokens.some((t) => t.kind === "import")) {
        warnings.push({
          title,
          error: "Widget scripts cannot use import statements.",
        });
        continue;
      }
      const program = parse(tokens, builtinUnaryFields);
      const entry = program.functions.find((f) => f.name === "main");
      if (!entry) {
        warnings.push({
          title,
          error: 'Widget script must define a "main" function.',
        });
        continue;
      }
      const missing: string[] = [];
      for (const param of entry.params) {
        if (param.name === "range" && !parsedBlock.directives.secrets[param.name]) {
          continue;
        }
        const requested =
          parsedBlock.directives.secrets[param.name] ?? param.name;
        if (!knownLower.has(requested.toLowerCase())) {
          missing.push(requested);
        }
      }
      if (missing.length > 0) {
        warnings.push({
          title,
          error: `Missing Vault secret${missing.length === 1 ? "" : "s"}: ${missing.join(", ")}.`,
        });
        continue;
      }
      verifySafescriptSignatureStatic({
        program,
        entryName: "main",
        contextLabel: "widget",
      });
    } catch (err) {
      warnings.push({
        title,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return warnings;
};
