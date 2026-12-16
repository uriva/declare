import {
  buildRedactionPatterns,
  executeVaultProxyRequest as executeSharedVaultProxyRequest,
  hostMatchesPattern,
  isBlockedPrivateHost,
  redactString,
  scrubBytes,
  type VaultProxyBlockedError,
  type VaultProxyRequestInput,
  type VaultProxyResult,
  type VaultProxySuccessResult,
  type VaultSecret,
} from "@uriv/vault";

export type DecryptedVaultSecret = VaultSecret;
export type {
  VaultProxyBlockedError,
  VaultProxyRequestInput,
  VaultProxyResult,
  VaultProxySuccessResult,
};

export const VAULT_REDACTION_MARKER = "[REDACTED_BY_DECLARE_VAULT]";

export { isBlockedPrivateHost };

export const hostMatchesVaultPattern = (host: string, pattern: string): boolean =>
  hostMatchesPattern(host, pattern);

export const buildVaultRedactionPatterns = (
  secrets: Array<Pick<DecryptedVaultSecret, "value">>,
): string[] => buildRedactionPatterns(secrets);

export const redactVaultString = (text: string, patterns: string[]): string =>
  redactString(text, patterns, VAULT_REDACTION_MARKER);

export const scrubVaultBytes = (
  bytes: Uint8Array,
  patterns: string[],
  contentType: string | null,
): Uint8Array => scrubBytes(bytes, patterns, contentType, VAULT_REDACTION_MARKER);

export const executeVaultProxyRequest = async (input: {
  request: VaultProxyRequestInput;
  vaultSecrets: DecryptedVaultSecret[];
  baseFetch?: typeof fetch;
}): Promise<VaultProxyResult> =>
  executeSharedVaultProxyRequest({
    ...input,
    redactionMarker: VAULT_REDACTION_MARKER,
    userAgent: "declare-vault-proxy/1.0",
  });
