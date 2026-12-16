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

// Post-quantum symmetric vault encryption: HKDF-SHA-256 (random 16-byte salt per secret)
// + AES-256-GCM (random 12-byte IV per secret) -> 128-bit post-quantum security against Grover's algorithm.
const deriveHkdfAes256Key = async (
  masterSecret: string,
  salt: Uint8Array<ArrayBuffer>,
): Promise<CryptoKey> => {
  const baseKey = await crypto.subtle.importKey(
    "raw",
    encoder.encode(masterSecret),
    "HKDF",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt,
      info: encoder.encode("declare-vault-pq1-aes256gcm"),
    },
    baseKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
};

const deriveLegacyV1Key = async (masterSecret: string): Promise<CryptoKey> => {
  const keyBytes = await crypto.subtle.digest(
    "SHA-256",
    encoder.encode(`declare-vault-v1:${masterSecret}`),
  );
  return crypto.subtle.importKey("raw", keyBytes, { name: "AES-GCM" }, false, [
    "encrypt",
    "decrypt",
  ]);
};

const toBase64 = (bytes: Uint8Array): string => {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
};

const fromBase64 = (b64: string): Uint8Array<ArrayBuffer> => {
  const bin = atob(b64);
  const buf = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
};

export const encryptSecretValue = async (
  masterSecret: string,
  plaintext: string,
): Promise<string> => {
  const saltBuf = new ArrayBuffer(16);
  const salt = new Uint8Array(saltBuf);
  crypto.getRandomValues(salt);

  const ivBuf = new ArrayBuffer(12);
  const iv = new Uint8Array(ivBuf);
  crypto.getRandomValues(iv);

  const key = await deriveHkdfAes256Key(masterSecret, salt);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    encoder.encode(plaintext),
  );
  return `pq1:${toBase64(salt)}:${toBase64(iv)}:${toBase64(new Uint8Array(cipherBuf))}`;
};

export const decryptSecretValue = async (
  masterSecret: string,
  ciphertext: string,
): Promise<string> => {
  const parts = ciphertext.split(":");
  if (parts[0] === "pq1" && parts.length === 4) {
    const salt = fromBase64(parts[1]);
    const iv = fromBase64(parts[2]);
    const data = fromBase64(parts[3]);
    const key = await deriveHkdfAes256Key(masterSecret, salt);
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      data,
    );
    return new TextDecoder().decode(plainBuf);
  }
  if (parts[0] === "v1" && parts.length === 3) {
    const key = await deriveLegacyV1Key(masterSecret);
    const iv = fromBase64(parts[1]);
    const data = fromBase64(parts[2]);
    const plainBuf = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv },
      key,
      data,
    );
    return new TextDecoder().decode(plainBuf);
  }
  throw new Error("Invalid encrypted secret format");
};

export const maskSecretValue = (value: string): string => {
  const trimmed = value.trim();
  if (trimmed.length <= 6) return "••••";
  return `${trimmed.slice(0, 4)}…${trimmed.slice(-4)}`;
};
