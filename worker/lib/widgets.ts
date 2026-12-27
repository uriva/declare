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
import { hostMatchesPattern, isBlockedPrivateHost } from "@uriv/vault";
import { sha256Hex } from "./crypto";
import { resolveVaultSecretsWithOAuthRefresh } from "./oauth";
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
  let out = text;
  for (const val of secretValues) {
    if (!val || val.length < 4) continue;
    out = out.split(val).join("[redacted]");
    const encoded = encodeURIComponent(val);
    if (encoded !== val) {
      out = out.split(encoded).join("[redacted]");
    }
  }
  return out;
};

const scrubWidgetData = (
  data: WidgetMetricData,
  secretValues: string[],
): WidgetMetricData => {
  if (secretValues.length === 0) return data;
  const scrub = (s: string | null | undefined): string | null | undefined =>
    typeof s === "string" ? scrubSecretsFromString(s, secretValues) : s;

  return {
    ...data,
    title: typeof data.title === "string" ? scrubSecretsFromString(data.title, secretValues) : undefined,
    value: scrubSecretsFromString(data.value, secretValues),
    delta: scrub(data.delta) ?? null,
    subtitle: scrub(data.subtitle) ?? null,
    linkLabel: scrub(data.linkLabel) ?? null,
    unit: scrub(data.unit) ?? null,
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
  };
};

export const createGuardedWidgetFetch = (options: {
  allowedHosts: string[] | null; // null means no host restriction beyond private-host blocking
  baseFetch?: typeof fetch;
}): typeof fetch => {
  const baseFetch = options.baseFetch ?? globalThis.fetch;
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

    const host = parsed.hostname.toLowerCase();
    if (isBlockedPrivateHost(host)) {
      throw new Error(`Host "${host}" is not allowed in widgets.`);
    }

    if (
      options.allowedHosts &&
      options.allowedHosts.length > 0 &&
      !options.allowedHosts.some((p) => hostMatchesPattern(host, p))
    ) {
      throw new Error(
        `Host "${host}" is not in the Vault secret's allowed hosts (${options.allowedHosts.join(", ")}).`,
      );
    }

    const method = (init?.method || (input instanceof Request ? input.method : "GET")).toUpperCase();
    if (!ALLOWED_METHODS.has(method)) {
      throw new Error(`HTTP method "${method}" is not allowed in read-only widgets.`);
    }

    const headers = new Headers(init?.headers);
    if (!headers.has("user-agent")) {
      headers.set("User-Agent", "declare-widget/1.0");
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), HTTP_TIMEOUT_MS);
    try {
      const res = await baseFetch(parsed.toString(), {
        ...init,
        method,
        headers,
        redirect: "manual",
        signal: controller.signal,
      });

      // Follow at most 1 safe redirect while re-checking host and stripping auth headers cross-host
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (location) {
          const nextUrl = new URL(location, parsed);
          const nextHost = nextUrl.hostname.toLowerCase();
          if (isBlockedPrivateHost(nextHost)) {
            throw new Error(`Redirect to blocked host "${nextHost}".`);
          }
          if (
            options.allowedHosts &&
            options.allowedHosts.length > 0 &&
            !options.allowedHosts.some((p) => hostMatchesPattern(nextHost, p))
          ) {
            throw new Error(`Redirect to disallowed host "${nextHost}".`);
          }
          const nextHeaders = new Headers(headers);
          if (nextHost !== host) {
            nextHeaders.delete("authorization");
            nextHeaders.delete("cookie");
            nextHeaders.delete("x-api-key");
          }
          return await baseFetch(nextUrl.toString(), {
            method: "GET",
            headers: nextHeaders,
            redirect: "error",
            signal: controller.signal,
          });
        }
      }
      return res;
    } finally {
      clearTimeout(timer);
    }
  };
};

export const executeSafescriptWidget = async (input: {
  code: string;
  vaultSecrets: Array<{ name: string; value: string; hosts: string[] }>;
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
  const usedSecrets: Array<{ name: string; value: string; hosts: string[] }> = [];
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
    args[param.name] = matched.value;
    usedSecrets.push(matched);
  }

  if (missingSecrets.length > 0) {
    throw new Error(
      `Missing Vault secret${missingSecrets.length === 1 ? "" : "s"}: ${missingSecrets.join(", ")}. Add ${missingSecrets.length === 1 ? "it" : "them"} in the Vault tab.`,
    );
  }

  // If any used secret specifies host restrictions, enforce the union of restricted hosts
  const hostLists = usedSecrets
    .map((s) => s.hosts.filter((h) => h.trim().length > 0))
    .filter((list) => list.length > 0);
  const allowedHosts =
    hostLists.length > 0 ? Array.from(new Set(hostLists.flat())) : null;

  const secretValues = usedSecrets.map((s) => s.value);
  const guardedFetch = createGuardedWidgetFetch({
    allowedHosts,
    baseFetch: input.baseFetch,
  });

  try {
    const rawOutput = await interpret(program, "main", args, {
      fetch: guardedFetch,
    });
    const appliedRange: WidgetAppliedRange | null = resolvedRange
      ? {
          preset: resolvedRange.preset,
          from: resolvedRange.from,
          to: resolvedRange.to,
          days: resolvedRange.days,
        }
      : null;
    const normalized = normalizeWidgetData(rawOutput, {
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
    const scrubbed = scrubWidgetData(normalized, secretValues);
    const payloadError = detectWidgetPayloadError(rawOutput, scrubbed);
    if (payloadError) {
      throw new Error(scrubSecretsFromString(payloadError, secretValues));
    }
    return scrubbed;
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    throw new Error(scrubSecretsFromString(rawMsg, secretValues));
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
    let vaultSecrets: Array<{ name: string; value: string; hosts: string[] }> = [];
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
    }

    result = await executeSafescriptWidget({
      code: normalizedCode,
      vaultSecrets,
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
      }
    } catch (err) {
      warnings.push({
        title,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return warnings;
};
