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
  buildSafescriptRedactionPatterns,
  containsAnyTrackedToken,
  createSecretGuardedRegistry as vaultCreateSecretGuardedRegistry,
  createSecretSentinelBindings,
  formatDisallowedSecretHostError,
  MAX_SAFESCRIPT_COMPLEXITY_DEGREE,
  normalizeBasicAuthSentinelHeader,
  redactString,
  scrubUnknownDeep as vaultScrubUnknownDeep,
  SENTINEL_PREFIX,
  verifySafescriptSecretPolicy as vaultVerifySafescriptSecretPolicy,
  verifySafescriptSignatureStatic as vaultVerifySafescriptSignatureStatic,
  type SecretSentinelBindings,
  type VaultSecretInput,
} from "@uriv/vault";

export {
  buildSafescriptRedactionPatterns,
  containsAnyTrackedToken,
  createSecretSentinelBindings,
  formatDisallowedSecretHostError,
  MAX_SAFESCRIPT_COMPLEXITY_DEGREE,
  normalizeBasicAuthSentinelHeader,
  SENTINEL_PREFIX,
  type SecretSentinelBindings,
  type VaultSecretInput,
};

const SAFESCRIPT_POLICY_RUNTIME = {
  computeSignature,
  complexityMaxDegree,
  checkSignatureAgainstRelation,
  builtinRegistry,
};

export const scrubWithPatterns = (
  text: string,
  patterns: ReadonlyArray<string>,
): string => redactString(text, patterns, "[redacted]");

export const scrubUnknownDeep = (
  value: unknown,
  patterns: ReadonlyArray<string>,
  seen = new WeakSet<object>(),
): unknown => vaultScrubUnknownDeep(value, patterns, "[redacted]", seen);

export const verifySafescriptSignatureStatic = (input: {
  program: Program;
  entryName: string;
  contextLabel: "widget" | "webhook filter";
  registry?: ReadonlyMap<string, OpEntry>;
}): Signature =>
  vaultVerifySafescriptSignatureStatic({
    runtime: SAFESCRIPT_POLICY_RUNTIME,
    program: input.program,
    entryName: input.entryName,
    contextLabel: input.contextLabel,
    registry: input.registry,
  });

export const verifySafescriptSecretPolicy = (input: {
  program: Program;
  entryName: string;
  secretByParam: ReadonlyMap<string, VaultSecretInput>;
  contextLabel: "widget" | "webhook filter";
  registry?: ReadonlyMap<string, OpEntry>;
}): {
  readonly sig: Signature;
  readonly secretsFlowingToHost: ReadonlyMap<string, VaultSecretInput[]>;
} =>
  vaultVerifySafescriptSecretPolicy({
    runtime: SAFESCRIPT_POLICY_RUNTIME,
    program: input.program,
    entryName: input.entryName,
    secretByParam: input.secretByParam,
    contextLabel: input.contextLabel,
    registry: input.registry,
  });

export const createSecretGuardedRegistry = (input: {
  trackedSentinels: Set<string>;
  extraSentinelRedactions: Set<string>;
  secretsFlowingToHost: ReadonlyMap<string, VaultSecretInput[]>;
  extraOps?: ReadonlyMap<string, OpEntry>;
}): ReadonlyMap<string, OpEntry> =>
  vaultCreateSecretGuardedRegistry({
    baseRegistry: builtinRegistry,
    trackedSentinels: input.trackedSentinels,
    extraSentinelRedactions: input.extraSentinelRedactions,
    secretsFlowingToHost: input.secretsFlowingToHost,
    extraOps: input.extraOps,
  });
