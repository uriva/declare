import {
  decryptSecretValue as decryptSharedSecretValue,
  encryptSecretValue as encryptSharedSecretValue,
  maskSecretValue,
} from "@uriv/vault";

const encoder = new TextEncoder();

export const toHex = (buffer: ArrayBuffer): string =>
  Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

export const timingSafeEqual = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
};

export const sha256Hex = async (input: string): Promise<string> => {
  const digest = await crypto.subtle.digest("SHA-256", encoder.encode(input));
  return toHex(digest);
};

export const hmacSha256Hex = async (
  secret: string,
  message: string,
): Promise<string> => {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return toHex(sig);
};

export const randomToken = (bytes = 24): string => {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return toHex(arr.buffer);
};

export const newId = (prefix: string): string =>
  `${prefix}_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;

const toBase64Url = (input: string): string =>
  btoa(unescape(encodeURIComponent(input)))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

const fromBase64Url = (input: string): string => {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  return decodeURIComponent(escape(atob(padded + "=".repeat(padLen))));
};

// Stateless signed magic link token: "<expiresMs>.<nonce>.<b64urlEmail>.<hmacHex>"
export const createMagicToken = async (
  authSecret: string,
  ttlMs = 7 * 24 * 60 * 60 * 1000,
  email = "owner@localhost",
): Promise<string> => {
  const expiresAt = Date.now() + ttlMs;
  const nonce = randomToken(12);
  const emailPart = toBase64Url(email.trim().toLowerCase());
  const payload = `${expiresAt}.${nonce}.${emailPart}`;
  const sig = await hmacSha256Hex(authSecret, `magic:${payload}`);
  return `${payload}.${sig}`;
};

export const verifyMagicToken = async (
  authSecret: string,
  token: string,
): Promise<{ valid: boolean; email: string | null }> => {
  const parts = token.trim().split(".");
  if (parts.length === 4) {
    const [expiresStr, nonce, emailPart, sig] = parts;
    const expiresAt = Number(expiresStr);
    if (!Number.isFinite(expiresAt) || Date.now() > expiresAt || !nonce || !sig) {
      return { valid: false, email: null };
    }
    const expected = await hmacSha256Hex(
      authSecret,
      `magic:${expiresStr}.${nonce}.${emailPart}`,
    );
    if (!timingSafeEqual(expected, sig)) return { valid: false, email: null };
    try {
      return { valid: true, email: fromBase64Url(emailPart) };
    } catch {
      return { valid: false, email: null };
    }
  }
  if (parts.length === 3) {
    const [expiresStr, nonce, sig] = parts;
    const expiresAt = Number(expiresStr);
    if (!Number.isFinite(expiresAt) || Date.now() > expiresAt || !nonce || !sig) {
      return { valid: false, email: null };
    }
    const expected = await hmacSha256Hex(
      authSecret,
      `magic:${expiresStr}.${nonce}`,
    );
    if (!timingSafeEqual(expected, sig)) return { valid: false, email: null };
    return { valid: true, email: "owner@localhost" };
  }
  return { valid: false, email: null };
};

export const generateLoginCode = (digits = 6): string => {
  const modulus = 10 ** digits;
  const maxUnbiased = Math.floor(0x1_0000_0000 / modulus) * modulus;
  const buf = new Uint32Array(1);
  while (true) {
    crypto.getRandomValues(buf);
    if (buf[0] < maxUnbiased) {
      return String(buf[0] % modulus).padStart(digits, "0");
    }
  }
};

export const normalizeLoginCode = (raw: string): string =>
  raw.replace(/[\s-]+/g, "").trim();

export const isValidLoginCode = (raw: string, digits = 6): boolean =>
  new RegExp(`^\\d{${digits}}$`).test(normalizeLoginCode(raw));

export const hashLoginCode = async (
  authSecret: string,
  email: string,
  code: string,
): Promise<string> =>
  hmacSha256Hex(
    authSecret,
    `login-code:${email.trim().toLowerCase()}:${normalizeLoginCode(code)}`,
  );

// Scoped HMAC tokens for signed webhook/tool callbacks.
export const createGlobalClaireToolToken = (
  toolSecret: string,
): Promise<string> => hmacSha256Hex(toolSecret, "claire:global");

export const verifyGlobalClaireToolToken = async (
  toolSecret: string,
  provided: string | null | undefined,
): Promise<boolean> => {
  if (!provided) return false;
  const expected = await createGlobalClaireToolToken(toolSecret);
  return timingSafeEqual(expected, provided);
};

export const createClaireToolToken = (
  toolSecret: string,
  projectId: string,
): Promise<string> => hmacSha256Hex(toolSecret, `claire:${projectId}`);

export const verifyClaireToolToken = async (
  toolSecret: string,
  projectId: string,
  provided: string | null | undefined,
): Promise<boolean> => {
  if (!provided) return false;
  const expected = await createClaireToolToken(toolSecret, projectId);
  return timingSafeEqual(expected, provided);
};

export const createWorkerToolToken = (
  toolSecret: string,
  projectId: string,
  issueId: string,
): Promise<string> => hmacSha256Hex(toolSecret, `worker:${projectId}:${issueId}`);

export const verifyWorkerToolToken = async (
  toolSecret: string,
  projectId: string,
  issueId: string,
  provided: string | null | undefined,
): Promise<boolean> => {
  if (!provided) return false;
  const expected = await createWorkerToolToken(toolSecret, projectId, issueId);
  return timingSafeEqual(expected, provided);
};

// Post-quantum symmetric vault encryption delegated to @uriv/vault (HKDF-SHA-256 + AES-256-GCM).
const DECLARE_VAULT_CRYPTO_OPTIONS = {
  hkdfInfo: "declare-vault-pq1-aes256gcm",
  legacyV1Prefix: "declare-vault-v1:",
} as const;

export const encryptSecretValue = (
  masterSecret: string,
  plaintext: string,
): Promise<string> =>
  encryptSharedSecretValue(masterSecret, plaintext, DECLARE_VAULT_CRYPTO_OPTIONS);

export const decryptSecretValue = (
  masterSecret: string,
  ciphertext: string,
): Promise<string> =>
  decryptSharedSecretValue(masterSecret, ciphertext, DECLARE_VAULT_CRYPTO_OPTIONS);

export { maskSecretValue };
