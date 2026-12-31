import {
  builtinRegistry,
  checkSignatureAgainstRelation,
  complexityMaxDegree,
  computeSignature,
  type OpEntry,
  type Program,
  type Signature,
} from "@uri/safescript";
import {
  buildRedactionPatterns,
  hostAllowed as vaultHostAllowed,
  isBlockedPrivateHost,
  normalizeHost,
  redactString,
  toBase64Utf8,
  type SentinelSecret,
} from "@uriv/vault";

export interface VaultSecretInput {
  name: string;
  value: string;
  hosts: string[];
}

export const SENTINEL_PREFIX = "vlt_sec_";
export const MAX_SAFESCRIPT_COMPLEXITY_DEGREE = 3;

const SECRET_FORBIDDEN_OPS = new Set([
  "stringSplit",
  "split",
  "stringSlice",
  "slice",
  "stringReplace",
  "stringRegex",
  "stringIncludes",
  "stringStartsWith",
  "stringEndsWith",
  "stringLower",
  "stringUpper",
  "base64urlDecode",
  "sha256",
  "ed25519PublicFromPrivate",
  "x25519PublicFromPrivate",
  "ed25519Sign",
  "aesEncrypt",
  "aesDecrypt",
  "tryAesDecrypt",
  "x25519DeriveKey",
  "hybridKemPublicFromPrivate",
  "hybridKemEncapsulate",
  "hybridKemDecapsulate",
  "hybridSignPublicFromPrivate",
  "hybridSign",
  "hybridVerify",
]);

const generateOpaqueSentinel = (): string => {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${SENTINEL_PREFIX}${hex}`;
};

const toBase64UrlUtf8 = (value: string): string =>
  toBase64Utf8(value).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

export interface SecretSentinelBindings {
  readonly placeholderByParam: ReadonlyMap<string, string>;
  readonly secretByParam: ReadonlyMap<string, VaultSecretInput>;
  readonly secretsByPlaceholder: ReadonlyMap<string, SentinelSecret>;
  readonly trackedSentinels: Set<string>;
  readonly extraSentinelRedactions: Set<string>;
  readonly baseRedactionPatterns: string[];
  readonly getAllRedactionPatterns: () => string[];
}

export const buildSafescriptRedactionPatterns = (input: {
  secrets: ReadonlyArray<{ value: string }>;
  sentinelValues: ReadonlyArray<string>;
  extraValues?: ReadonlyArray<string>;
}): string[] => {
  const seen = new Set<string>();
  const add = (val: string) => {
    if (val.length >= 4) seen.add(val);
  };

  for (const pat of buildRedactionPatterns(input.secrets, 4)) {
    add(pat);
  }
  for (const extra of input.extraValues ?? []) {
    if (!extra) continue;
    for (const pat of buildRedactionPatterns([{ value: extra }], 4)) {
      add(pat);
    }
  }
  for (const sentinel of input.sentinelValues) {
    for (const pat of buildRedactionPatterns([{ value: sentinel }], 4)) {
      add(pat);
    }
    add(toBase64UrlUtf8(sentinel));
  }

  return [...seen].sort((a, b) => b.length - a.length);
};

export const createSecretSentinelBindings = (
  boundParams: ReadonlyArray<{ paramName: string; secret: VaultSecretInput }>,
  extraRedactionValues?: ReadonlyArray<string>,
): SecretSentinelBindings => {
  const placeholderByParam = new Map<string, string>();
  const secretByParam = new Map<string, VaultSecretInput>();
  const secretsByPlaceholder = new Map<string, SentinelSecret>();
  const trackedSentinels = new Set<string>();
  const extraSentinelRedactions = new Set<string>();
  const usedSecrets: VaultSecretInput[] = [];

  for (const { paramName, secret } of boundParams) {
    const normalizedHosts = secret.hosts
      .map((h) => h.trim())
      .filter((h) => h.length > 0);
    const normalizedSecret: VaultSecretInput = {
      name: secret.name,
      value: secret.value,
      hosts: normalizedHosts,
    };
    const placeholder = generateOpaqueSentinel();
    placeholderByParam.set(paramName, placeholder);
    secretByParam.set(paramName, normalizedSecret);
    secretsByPlaceholder.set(placeholder, {
      name: normalizedSecret.name,
      value: normalizedSecret.value,
      hosts: normalizedHosts,
    });
    trackedSentinels.add(placeholder);
    usedSecrets.push(normalizedSecret);
  }

  const sentinelValues = Array.from(trackedSentinels);
  const baseRedactionPatterns = buildSafescriptRedactionPatterns({
    secrets: usedSecrets,
    sentinelValues,
    extraValues: extraRedactionValues,
  });

  const getAllRedactionPatterns = (): string[] => {
    if (extraSentinelRedactions.size === 0) return baseRedactionPatterns;
    const merged = new Set(baseRedactionPatterns);
    for (const derived of extraSentinelRedactions) {
      if (derived.length >= 4) merged.add(derived);
    }
    return [...merged].sort((a, b) => b.length - a.length);
  };

  return {
    placeholderByParam,
    secretByParam,
    secretsByPlaceholder,
    trackedSentinels,
    extraSentinelRedactions,
    baseRedactionPatterns,
    getAllRedactionPatterns,
  };
};

export const scrubWithPatterns = (
  text: string,
  patterns: ReadonlyArray<string>,
): string => {
  if (!text || patterns.length === 0) return text;
  return redactString(text, patterns, "[redacted]");
};

export const scrubUnknownDeep = (
  value: unknown,
  patterns: ReadonlyArray<string>,
  seen = new WeakSet<object>(),
): unknown => {
  if (patterns.length === 0) return value;
  if (typeof value === "string") {
    return scrubWithPatterns(value, patterns);
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubUnknownDeep(item, patterns, seen));
  }
  if (value && typeof value === "object") {
    if (seen.has(value)) return value;
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[scrubWithPatterns(k, patterns)] = scrubUnknownDeep(v, patterns, seen);
    }
    return out;
  }
  return value;
};

export const formatDisallowedSecretHostError = (
  targetHost: string,
  secretName: string,
  allowedHosts: ReadonlyArray<string>,
): string =>
  allowedHosts.length === 0
    ? `Host "${targetHost}" is not in the Vault secret's allowed hosts: Vault secret "${secretName}" has no allowed hosts configured.`
    : `Host "${targetHost}" is not in the Vault secret's allowed hosts for "${secretName}" (${allowedHosts.join(", ")}).`;

export const verifySafescriptSignatureStatic = (input: {
  program: Program;
  entryName: string;
  contextLabel: "widget" | "webhook filter";
  registry?: ReadonlyMap<string, OpEntry>;
}): Signature => {
  const sig = computeSignature(
    input.program,
    input.entryName,
    input.registry ?? builtinRegistry,
  );
  const degree = complexityMaxDegree(sig);
  if (degree > MAX_SAFESCRIPT_COMPLEXITY_DEGREE) {
    throw new Error(
      `Script complexity degree ${degree} exceeds maximum allowed (${MAX_SAFESCRIPT_COMPLEXITY_DEGREE}).`,
    );
  }

  for (const host of sig.hosts) {
    const cleanHost = normalizeHost(host);
    if (isBlockedPrivateHost(cleanHost)) {
      throw new Error(
        input.contextLabel === "widget"
          ? `Host "${cleanHost}" is not allowed in widgets.`
          : `Host "${cleanHost}" is not allowed in webhook filters.`,
      );
    }
  }

  return sig;
};

export const verifySafescriptSecretPolicy = (input: {
  program: Program;
  entryName: string;
  secretByParam: ReadonlyMap<string, VaultSecretInput>;
  contextLabel: "widget" | "webhook filter";
  registry?: ReadonlyMap<string, OpEntry>;
}): {
  readonly sig: Signature;
  readonly secretsFlowingToHost: ReadonlyMap<string, VaultSecretInput[]>;
} => {
  const sig = verifySafescriptSignatureStatic({
    program: input.program,
    entryName: input.entryName,
    contextLabel: input.contextLabel,
    registry: input.registry,
  });

  const secretsFlowingToHost = new Map<string, VaultSecretInput[]>();
  const violations: string[] = [];

  checkSignatureAgainstRelation(sig, (arrivingLabels, sink) => {
    if (!sink.startsWith("host:")) return true;
    const targetHost = normalizeHost(sink.slice("host:".length));
    const flowingSecrets: VaultSecretInput[] = [];
    const seenSecretNames = new Set<string>();

    for (const label of arrivingLabels) {
      if (!label.startsWith("param:")) continue;
      const paramName = label.slice("param:".length);
      const secret = input.secretByParam.get(paramName);
      if (!secret) continue;

      if (!seenSecretNames.has(secret.name)) {
        seenSecretNames.add(secret.name);
        flowingSecrets.push(secret);
      }

      const allowedHosts = secret.hosts
        .map((h) => h.trim())
        .filter((h) => h.length > 0);
      if (allowedHosts.length === 0 || !vaultHostAllowed(targetHost, allowedHosts)) {
        violations.push(
          formatDisallowedSecretHostError(targetHost, secret.name, allowedHosts),
        );
        return false;
      }
    }

    if (flowingSecrets.length > 0) {
      const existing = secretsFlowingToHost.get(targetHost) ?? [];
      for (const s of flowingSecrets) {
        if (!existing.some((e) => e.name === s.name)) {
          existing.push(s);
        }
      }
      secretsFlowingToHost.set(targetHost, existing);
    }

    return true;
  });

  if (violations.length > 0) {
    throw new Error(violations[0]);
  }

  return { sig, secretsFlowingToHost };
};

export const containsAnyTrackedToken = (
  value: unknown,
  tokens: ReadonlySet<string>,
): boolean => {
  if (tokens.size === 0) return false;
  if (typeof value === "string") {
    for (const tok of tokens) {
      if (tok && value.includes(tok)) return true;
    }
    return false;
  }
  if (Array.isArray(value)) {
    for (const item of value) {
      if (containsAnyTrackedToken(item, tokens)) return true;
    }
    return false;
  }
  if (value && typeof value === "object") {
    for (const val of Object.values(value as Record<string, unknown>)) {
      if (containsAnyTrackedToken(val, tokens)) return true;
    }
  }
  return false;
};

export const createSecretGuardedRegistry = (input: {
  trackedSentinels: Set<string>;
  extraSentinelRedactions: Set<string>;
  secretsFlowingToHost: ReadonlyMap<string, VaultSecretInput[]>;
  extraOps?: ReadonlyMap<string, OpEntry>;
}): ReadonlyMap<string, OpEntry> => {
  const wrapped = new Map<string, OpEntry>();

  for (const [opName, baseEntry] of builtinRegistry.entries()) {
    if (SECRET_FORBIDDEN_OPS.has(opName)) {
      wrapped.set(opName, {
        ...baseEntry,
        create: (staticParams) => {
          const inner = baseEntry.create(staticParams);
          return {
            ...inner,
            run: async (params: unknown) => {
              if (containsAnyTrackedToken(params, input.trackedSentinels)) {
                throw new Error(
                  `Vault secrets are opaque handles and cannot be inspected or transformed with '${opName}'.`,
                );
              }
              return inner.run(params);
            },
          };
        },
      });
      continue;
    }

    if (opName === "base64urlEncode") {
      wrapped.set(opName, {
        ...baseEntry,
        create: (staticParams) => {
          const inner = baseEntry.create(staticParams);
          return {
            ...inner,
            run: async (params: unknown) => {
              const hadSentinel = containsAnyTrackedToken(
                params,
                input.trackedSentinels,
              );
              const out = await inner.run(params);
              if (hadSentinel) {
                const encodedVal =
                  typeof out === "string"
                    ? out
                    : out &&
                        typeof out === "object" &&
                        typeof (out as { encoded?: unknown }).encoded === "string"
                      ? (out as { encoded: string }).encoded
                      : null;
                if (encodedVal && encodedVal.length >= 4) {
                  input.trackedSentinels.add(encodedVal);
                  input.extraSentinelRedactions.add(encodedVal);
                }
              }
              return out;
            },
          };
        },
      });
      continue;
    }

    if (opName === "httpRequest") {
      wrapped.set(opName, {
        ...baseEntry,
        create: (staticParams) => {
          const inner = baseEntry.create(staticParams);
          const declaredHost = normalizeHost(String(staticParams.host ?? ""));
          return {
            ...inner,
            run: async (params: unknown) => {
              const rec =
                params && typeof params === "object"
                  ? (params as { subdomain?: unknown })
                  : null;
              const sub =
                typeof rec?.subdomain === "string" ? rec.subdomain.trim() : "";
              const runtimeHost = sub
                ? normalizeHost(`${sub}.${declaredHost}`)
                : declaredHost;
              const requiredSecrets =
                input.secretsFlowingToHost.get(declaredHost) ?? [];
              for (const secret of requiredSecrets) {
                const allowedHosts = secret.hosts
                  .map((h) => h.trim())
                  .filter((h) => h.length > 0);
                if (
                  allowedHosts.length === 0 ||
                  !vaultHostAllowed(runtimeHost, allowedHosts)
                ) {
                  throw new Error(
                    formatDisallowedSecretHostError(
                      runtimeHost,
                      secret.name,
                      allowedHosts,
                    ),
                  );
                }
              }
              return inner.run(params);
            },
          };
        },
      });
      continue;
    }

    wrapped.set(opName, baseEntry);
  }

  if (input.extraOps) {
    for (const [opName, entry] of input.extraOps.entries()) {
      wrapped.set(opName, entry);
    }
  }

  return wrapped;
};

/**
 * If an Authorization header uses Basic auth with base64url (e.g. from Safescript's
 * `base64urlEncode(secret + ":")`) and its decoded text contains our sentinel prefix,
 * normalize it to standard padded Base64 so `@uriv/vault`'s `substituteSentinelRequest`
 * decodes, substitutes the real credential, and re-encodes as standard Base64.
 */
export const normalizeBasicAuthSentinelHeader = (
  headerValue: string,
  sentinelPrefix = SENTINEL_PREFIX,
): string => {
  const match = headerValue.match(/^Basic\s+([A-Za-z0-9+/_-]+=*)$/i);
  if (!match) return headerValue;
  const rawToken = match[1];
  const stdBase64 = rawToken
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(rawToken.length / 4) * 4, "=");
  try {
    const bin = atob(stdBase64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) {
      bytes[i] = bin.charCodeAt(i);
    }
    const decoded = new TextDecoder().decode(bytes);
    if (decoded.includes(sentinelPrefix)) {
      return `Basic ${stdBase64}`;
    }
  } catch {
    // Ignore malformed base64
  }
  return headerValue;
};
