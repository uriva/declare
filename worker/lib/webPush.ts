import type { Issue, IssueComment, Project } from "../../src/types";
import { getVaultKey, type Env } from "../types";
import { decryptSecretValue, encryptSecretValue } from "./crypto";
import {
  deletePushSubscriptionsByEndpoints,
  listAssignedIssues,
  listPushSubscriptionsForUser,
  type PushSubscriptionRecord,
} from "./store";

const encoder = new TextEncoder();
const VAPID_CONFIG_KEY = "web_push_vapid";
const DEFAULT_VAPID_SUBJECT = "mailto:admin@example.com";
const RECORD_SIZE = 4096;

export interface VapidKeyPair {
  publicKey: string; // 65-byte uncompressed P-256 public key, base64url
  privateKeyJwk: JsonWebKey;
}

export interface WebPushPayload {
  title: string;
  body: string;
  url: string;
  tag: string;
  unreadCount: number;
}

export type AssignmentPushReason =
  | "opened"
  | "updated"
  | "reassigned"
  | "notified"
  | "kill_proposal";

export const bytesToBase64Url = (bytes: Uint8Array): string => {
  let bin = "";
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};

export const base64UrlToBytes = (input: string): Uint8Array<ArrayBuffer> => {
  const padded = input.trim().replace(/-/g, "+").replace(/_/g, "/");
  const padLen = (4 - (padded.length % 4)) % 4;
  const bin = atob(padded + "=".repeat(padLen));
  const buf = new ArrayBuffer(bin.length);
  const out = new Uint8Array(buf);
  for (let i = 0; i < bin.length; i++) {
    out[i] = bin.charCodeAt(i);
  }
  return out;
};

const concatBytes = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  let total = 0;
  for (const p of parts) total += p.byteLength;
  const buf = new ArrayBuffer(total);
  const out = new Uint8Array(buf);
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.byteLength;
  }
  return out;
};

const hmacSha256 = async (
  keyBytes: Uint8Array<ArrayBuffer>,
  data: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> => {
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, data);
  return new Uint8Array(sig as ArrayBuffer);
};

export const generateVapidKeyPair = async (): Promise<VapidKeyPair> => {
  const keyPair = (await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  )) as CryptoKeyPair;
  const rawPublic = new Uint8Array(
    await crypto.subtle.exportKey("raw", keyPair.publicKey),
  );
  const privateKeyJwk = (await crypto.subtle.exportKey(
    "jwk",
    keyPair.privateKey,
  )) as JsonWebKey;
  return {
    publicKey: bytesToBase64Url(rawPublic),
    privateKeyJwk,
  };
};

interface StoredVapidConfig {
  publicKey: string;
  encryptedPrivateKeyJwk: string;
}

const readStoredVapid = async (
  env: Env,
): Promise<VapidKeyPair | null> => {
  const row = (await env.DB.prepare(
    "SELECT value_json FROM system_config WHERE key = ? LIMIT 1",
  )
    .bind(VAPID_CONFIG_KEY)
    .first()) as { value_json?: unknown } | null;
  if (!row?.value_json) return null;
  const parsed = JSON.parse(String(row.value_json)) as Partial<StoredVapidConfig>;
  if (
    typeof parsed.publicKey !== "string" ||
    typeof parsed.encryptedPrivateKeyJwk !== "string"
  ) {
    return null;
  }
  const jwkJson = await decryptSecretValue(
    getVaultKey(env),
    parsed.encryptedPrivateKeyJwk,
  );
  return {
    publicKey: parsed.publicKey,
    privateKeyJwk: JSON.parse(jwkJson) as JsonWebKey,
  };
};

export const getOrCreateVapidKeys = async (env: Env): Promise<VapidKeyPair> => {
  const existing = await readStoredVapid(env);
  if (existing) return existing;

  const generated = await generateVapidKeyPair();
  const encryptedPrivateKeyJwk = await encryptSecretValue(
    getVaultKey(env),
    JSON.stringify(generated.privateKeyJwk),
  );
  const payload: StoredVapidConfig = {
    publicKey: generated.publicKey,
    encryptedPrivateKeyJwk,
  };

  // Race-safe atomic insert: if another isolate inserted first, re-read wins.
  await env.DB.prepare(
    `INSERT OR IGNORE INTO system_config (key, value_json, updated_at)
     VALUES (?, ?, ?)`,
  )
    .bind(VAPID_CONFIG_KEY, JSON.stringify(payload), Date.now())
    .run();

  return (await readStoredVapid(env)) ?? generated;
};

/**
 * Creates RFC 8292 VAPID Authorization header (`vapid t=<jwt>, k=<publicKey>`).
 */
export const createVapidAuthHeader = async (
  endpoint: string,
  vapidKeys: VapidKeyPair,
  subject = DEFAULT_VAPID_SUBJECT,
  nowSec = Math.floor(Date.now() / 1000),
): Promise<string> => {
  const aud = new URL(endpoint).origin;
  const exp = nowSec + 12 * 3600;
  const headerB64 = bytesToBase64Url(
    encoder.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })),
  );
  const payloadB64 = bytesToBase64Url(
    encoder.encode(JSON.stringify({ aud, exp, sub: subject })),
  );
  const signingInput = `${headerB64}.${payloadB64}`;

  const privateKey = await crypto.subtle.importKey(
    "jwk",
    vapidKeys.privateKeyJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign(
      { name: "ECDSA", hash: "SHA-256" },
      privateKey,
      encoder.encode(signingInput),
    ),
  );
  const jwt = `${signingInput}.${bytesToBase64Url(sig)}`;
  return `vapid t=${jwt}, k=${vapidKeys.publicKey}`;
};

/**
 * Encrypts a Web Push payload using RFC 8291 / RFC 8188 (`aes128gcm` content encoding).
 */
export const encryptWebPushPayload = async (
  plaintext: Uint8Array,
  subscriberPublicKeyBase64Url: string,
  subscriberAuthBase64Url: string,
): Promise<Uint8Array<ArrayBuffer>> => {
  const uaPublic = base64UrlToBytes(subscriberPublicKeyBase64Url);
  const authSecret = base64UrlToBytes(subscriberAuthBase64Url);
  if (uaPublic.byteLength !== 65 || uaPublic[0] !== 0x04) {
    throw new Error("Invalid subscriber p256dh public key");
  }
  if (authSecret.byteLength !== 16) {
    throw new Error("Invalid subscriber auth secret");
  }
  if (plaintext.byteLength + 1 > RECORD_SIZE - 16) {
    throw new Error("Web push payload exceeds single-record size limit");
  }

  const asKeyPair = (await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  )) as CryptoKeyPair;
  const asPublic = new Uint8Array(
    await crypto.subtle.exportKey("raw", asKeyPair.publicKey),
  );
  const uaCryptoKey = await crypto.subtle.importKey(
    "raw",
    uaPublic,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const ecdhSecret = new Uint8Array(
    await crypto.subtle.deriveBits(
      { name: "ECDH", public: uaCryptoKey },
      asKeyPair.privateKey,
      256,
    ),
  );

  const saltBuf = new ArrayBuffer(16);
  const salt = new Uint8Array(saltBuf);
  crypto.getRandomValues(salt);

  // RFC 8291 §3.3 HKDF key derivation
  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concatBytes(
    encoder.encode("WebPush: info\0"),
    uaPublic,
    asPublic,
  );
  const ikm = await hmacSha256(prkKey, concatBytes(keyInfo, new Uint8Array([1])));

  const prk = await hmacSha256(salt, ikm);
  const cekInfo = encoder.encode("Content-Encoding: aes128gcm\0");
  const cekFull = await hmacSha256(
    prk,
    concatBytes(cekInfo, new Uint8Array([1])),
  );
  const cek = cekFull.slice(0, 16);

  const nonceInfo = encoder.encode("Content-Encoding: nonce\0");
  const nonceFull = await hmacSha256(
    prk,
    concatBytes(nonceInfo, new Uint8Array([1])),
  );
  const nonce = nonceFull.slice(0, 12);

  // RFC 8188 final record delimiter 0x02
  const paddedPlaintext = concatBytes(plaintext, new Uint8Array([2]));
  const aesKey = await crypto.subtle.importKey(
    "raw",
    cek,
    { name: "AES-GCM" },
    false,
    ["encrypt"],
  );
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce, tagLength: 128 },
      aesKey,
      paddedPlaintext,
    ),
  );

  // RFC 8188 §2.1 header: salt (16) || rs (4 BE) || idlen (1) || keyid (65)
  const rsBytes = new Uint8Array(4);
  new DataView(rsBytes.buffer).setUint32(0, RECORD_SIZE, false);
  const idLenBytes = new Uint8Array([asPublic.byteLength]);

  return concatBytes(salt, rsBytes, idLenBytes, asPublic, ciphertext);
};

export interface SendPushResult {
  ok: boolean;
  status?: number;
  gone?: boolean;
  error?: string;
}

export const sendWebPushToSubscription = async (
  subscription: Pick<PushSubscriptionRecord, "endpoint" | "p256dh" | "auth">,
  payload: WebPushPayload,
  vapidKeys: VapidKeyPair,
  fetcher: typeof fetch = fetch,
): Promise<SendPushResult> => {
  try {
    const plaintext = encoder.encode(JSON.stringify(payload));
    const [encryptedBody, authHeader] = await Promise.all([
      encryptWebPushPayload(plaintext, subscription.p256dh, subscription.auth),
      createVapidAuthHeader(subscription.endpoint, vapidKeys),
    ]);

    const res = await fetcher(subscription.endpoint, {
      method: "POST",
      redirect: "manual",
      headers: {
        Authorization: authHeader,
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: "86400",
        Urgency: "high",
      },
      body: encryptedBody,
    });

    if (res.status === 404 || res.status === 410) {
      return { ok: false, status: res.status, gone: true };
    }
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        ok: false,
        status: res.status,
        error: `Push service ${res.status}: ${text.slice(0, 160)}`.trim(),
      };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
};

const summarizePushBody = (raw: string, maxChars = 160): string => {
  const plain = raw
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_~>#]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!plain) return "Open declare to review and reply.";
  if (plain.length <= maxChars) return plain;
  return `${plain.slice(0, maxChars - 1).trimEnd()}…`;
};

const truncateTitle = (raw: string, maxChars = 100): string => {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, maxChars - 1).trimEnd()}…`;
};

export interface NotifyUserAssignedPushInput {
  project: Pick<Project, "name" | "slug" | "ownerEmail">;
  issue: Pick<Issue, "id" | "number" | "title" | "body"> & {
    assigneeLabel?: string | null;
  };
  comment?: Pick<IssueComment, "id" | "body"> | null;
  reason: AssignmentPushReason;
  urgent?: boolean;
  toEmail?: string;
}

export const buildAssignmentPushPayload = (
  input: NotifyUserAssignedPushInput,
  unreadCount: number,
): WebPushPayload => {
  const basePrefix =
    input.reason === "kill_proposal"
      ? `${input.project.name} · Kill proposal #${input.issue.number}`
      : `${input.project.name} · #${input.issue.number}`;
  const prefix = input.urgent ? `Urgent · ${basePrefix}` : basePrefix;
  const title = truncateTitle(`${prefix}: ${input.issue.title}`, 110);
  const body = summarizePushBody(input.comment?.body ?? input.issue.body);
  const url = `/projects/${encodeURIComponent(input.project.slug)}/issues/${input.issue.number}${
    input.comment ? `#comment-${encodeURIComponent(input.comment.id)}` : ""
  }`;
  return {
    title,
    body,
    url,
    tag: `declare-issue-${input.issue.id}`,
    unreadCount: Math.max(1, unreadCount),
  };
};

export const notifyUserAssignedPush = async (
  env: Env,
  input: NotifyUserAssignedPushInput,
  fetcher: typeof fetch = fetch,
): Promise<{ sent: number; removed: number; failed: number }> => {
  const recipient = (
    input.toEmail?.trim() ||
    (input.issue.assigneeLabel?.includes("@")
      ? input.issue.assigneeLabel.trim()
      : "") ||
    input.project.ownerEmail
  ).toLowerCase();

  if (!recipient || !recipient.includes("@")) {
    return { sent: 0, removed: 0, failed: 0 };
  }

  const subscriptions = await listPushSubscriptionsForUser(env.DB, recipient);
  if (subscriptions.length === 0) {
    return { sent: 0, removed: 0, failed: 0 };
  }

  const [assigned, vapidKeys] = await Promise.all([
    listAssignedIssues(env.DB, recipient).catch(() => []),
    getOrCreateVapidKeys(env),
  ]);
  const unreadCount = Math.max(
    1,
    assigned.filter((i) => i.isUnread).length,
  );
  const payload = buildAssignmentPushPayload(input, unreadCount);

  const results = await Promise.all(
    subscriptions.map(async (sub) => ({
      endpoint: sub.endpoint,
      result: await sendWebPushToSubscription(sub, payload, vapidKeys, fetcher),
    })),
  );

  let sent = 0;
  let failed = 0;
  const goneEndpoints: string[] = [];

  for (const item of results) {
    if (item.result.ok) {
      sent += 1;
    } else if (item.result.gone) {
      goneEndpoints.push(item.endpoint);
    } else {
      failed += 1;
    }
  }

  if (goneEndpoints.length > 0) {
    await deletePushSubscriptionsByEndpoints(env.DB, goneEndpoints).catch(
      () => undefined,
    );
  }

  return { sent, removed: goneEndpoints.length, failed };
};

export const notifyUserChatReplyPush = async (
  env: Env,
  input: {
    project: Pick<Project, "id" | "slug" | "name">;
    toEmail: string;
    body: string;
  },
  fetcher: typeof fetch = fetch,
): Promise<{ sent: number; removed: number; failed: number }> => {
  const recipient = input.toEmail.trim().toLowerCase();
  if (!recipient || !recipient.includes("@")) {
    return { sent: 0, removed: 0, failed: 0 };
  }

  const subscriptions = await listPushSubscriptionsForUser(env.DB, recipient);
  if (subscriptions.length === 0) {
    return { sent: 0, removed: 0, failed: 0 };
  }

  const vapidKeys = await getOrCreateVapidKeys(env);
  const payload: WebPushPayload = {
    title: truncateTitle(`${input.project.name} · Claire`, 110),
    body: summarizePushBody(input.body),
    url: `/projects/${encodeURIComponent(input.project.slug)}/chat`,
    tag: `declare-chat-${input.project.id}`,
    unreadCount: 1,
  };

  const results = await Promise.all(
    subscriptions.map(async (sub) => ({
      endpoint: sub.endpoint,
      result: await sendWebPushToSubscription(sub, payload, vapidKeys, fetcher),
    })),
  );

  let sent = 0;
  let failed = 0;
  const goneEndpoints: string[] = [];

  for (const item of results) {
    if (item.result.ok) {
      sent += 1;
    } else if (item.result.gone) {
      goneEndpoints.push(item.endpoint);
    } else {
      failed += 1;
    }
  }

  if (goneEndpoints.length > 0) {
    await deletePushSubscriptionsByEndpoints(env.DB, goneEndpoints).catch(
      () => undefined,
    );
  }

  return { sent, removed: goneEndpoints.length, failed };
};
