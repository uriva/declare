import { describe, expect, it } from "vitest";
import {
  base64UrlToBytes,
  buildAssignmentPushPayload,
  bytesToBase64Url,
  createVapidAuthHeader,
  encryptWebPushPayload,
  generateVapidKeyPair,
  notifyUserAssignedPush,
} from "../worker/lib/webPush";
import type { Env } from "../worker/types";

const encoder = new TextEncoder();
const decoder = new TextDecoder();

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
  return new Uint8Array((await crypto.subtle.sign("HMAC", key, data)) as ArrayBuffer);
};

const concat = (...parts: Uint8Array[]): Uint8Array<ArrayBuffer> => {
  let len = 0;
  for (const p of parts) len += p.byteLength;
  const buf = new ArrayBuffer(len);
  const out = new Uint8Array(buf);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
};

/**
 * Independent RFC 8291 / RFC 8188 receiver-side decryption to prove wire compatibility.
 */
const decryptAes128GcmPush = async (
  body: Uint8Array,
  uaPrivateKey: CryptoKey,
  uaPublicRaw: Uint8Array,
  authSecret: Uint8Array<ArrayBuffer>,
): Promise<string> => {
  const salt = new Uint8Array(body.slice(0, 16));
  const rs = new DataView(body.buffer, body.byteOffset + 16, 4).getUint32(0, false);
  expect(rs).toBe(4096);
  const idlen = body[20];
  expect(idlen).toBe(65);
  const asPublicRaw = new Uint8Array(body.slice(21, 21 + idlen));
  const ciphertext = new Uint8Array(body.slice(21 + idlen));

  const asPublicKey = await crypto.subtle.importKey(
    "raw",
    asPublicRaw,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const ecdhSecret = new Uint8Array(
    (await crypto.subtle.deriveBits(
      { name: "ECDH", public: asPublicKey },
      uaPrivateKey,
      256,
    )) as ArrayBuffer,
  );

  const prkKey = await hmacSha256(authSecret, ecdhSecret);
  const keyInfo = concat(encoder.encode("WebPush: info\0"), uaPublicRaw, asPublicRaw);
  const ikm = await hmacSha256(prkKey, concat(keyInfo, new Uint8Array([1])));

  const prk = await hmacSha256(salt, ikm);
  const cek = (
    await hmacSha256(
      prk,
      concat(encoder.encode("Content-Encoding: aes128gcm\0"), new Uint8Array([1])),
    )
  ).slice(0, 16);
  const nonce = (
    await hmacSha256(
      prk,
      concat(encoder.encode("Content-Encoding: nonce\0"), new Uint8Array([1])),
    )
  ).slice(0, 12);

  const aesKey = await crypto.subtle.importKey(
    "raw",
    cek,
    { name: "AES-GCM" },
    false,
    ["decrypt"],
  );
  const padded = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: nonce, tagLength: 128 },
      aesKey,
      ciphertext,
    ),
  );
  // Strip trailing RFC 8188 0x02 delimiter
  expect(padded[padded.byteLength - 1]).toBe(2);
  return decoder.decode(padded.slice(0, padded.byteLength - 1));
};

describe("webPush cryptography (RFC 8291 + RFC 8292)", () => {
  it("encrypts payloads with aes128gcm that decrypt cleanly on the subscriber side", async () => {
    const uaKeyPair = (await crypto.subtle.generateKey(
      { name: "ECDH", namedCurve: "P-256" },
      true,
      ["deriveBits"],
    )) as CryptoKeyPair;
    const uaPublicRaw = new Uint8Array(
      await crypto.subtle.exportKey("raw", uaKeyPair.publicKey),
    );
    const authBuf = new ArrayBuffer(16);
    const authSecret = new Uint8Array(authBuf);
    crypto.getRandomValues(authSecret);

    const payload = JSON.stringify({
      title: "acme-app · #33: Update Berlin pricing",
      body: "May I update the main document?",
      url: "/projects/acme-app/issues/33",
      tag: "declare-issue-iss_33",
      unreadCount: 3,
    });

    const encrypted = await encryptWebPushPayload(
      encoder.encode(payload),
      bytesToBase64Url(uaPublicRaw),
      bytesToBase64Url(authSecret),
    );

    const decrypted = await decryptAes128GcmPush(
      encrypted,
      uaKeyPair.privateKey,
      uaPublicRaw,
      authSecret,
    );
    expect(decrypted).toBe(payload);
  });

  it("signs verifiable ES256 VAPID Authorization headers matching endpoint origin", async () => {
    const vapid = await generateVapidKeyPair();
    const nowSec = 1_800_000_000;
    const header = await createVapidAuthHeader(
      "https://web.push.apple.com/Q1234567890",
      vapid,
      "mailto:no-reply@example.com",
      nowSec,
    );

    expect(header.startsWith("vapid t=")).toBe(true);
    const match = header.match(/^vapid t=([^,]+), k=(.+)$/);
    expect(match).not.toBeNull();
    const jwt = match![1];
    const pubKeyStr = match![2];
    expect(pubKeyStr).toBe(vapid.publicKey);

    const [hB64, pB64, sB64] = jwt.split(".");
    const parsedHeader = JSON.parse(decoder.decode(base64UrlToBytes(hB64)));
    const parsedPayload = JSON.parse(decoder.decode(base64UrlToBytes(pB64)));
    expect(parsedHeader).toEqual({ typ: "JWT", alg: "ES256" });
    expect(parsedPayload).toEqual({
      aud: "https://web.push.apple.com",
      exp: nowSec + 12 * 3600,
      sub: "mailto:no-reply@example.com",
    });

    const verifyKey = await crypto.subtle.importKey(
      "raw",
      base64UrlToBytes(pubKeyStr),
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["verify"],
    );
    const ok = await crypto.subtle.verify(
      { name: "ECDSA", hash: "SHA-256" },
      verifyKey,
      base64UrlToBytes(sB64),
      encoder.encode(`${hB64}.${pB64}`),
    );
    expect(ok).toBe(true);
  });
});

describe("buildAssignmentPushPayload & notifyUserAssignedPush", () => {
  it("builds a clean plain-text push payload with unread badge count", () => {
    const payload = buildAssignmentPushPayload(
      {
        project: {
          name: "acme-app",
          slug: "acme-app",
          ownerEmail: "owner@example.com",
        },
        issue: {
          id: "iss_33",
          number: 33,
          title: "Approve Berlin pricing update",
          body: "**Bottom line:** Ready to switch `Berlin` to [new plan](https://acme.example.com).",
        },
        reason: "opened",
      },
      2,
    );

    expect(payload.title).toBe("acme-app · #33: Approve Berlin pricing update");
    expect(payload.body).toBe("Bottom line: Ready to switch Berlin to new plan.");
    expect(payload.url).toBe("/projects/acme-app/issues/33");
    expect(payload.tag).toBe("declare-issue-iss_33");
    expect(payload.unreadCount).toBe(2);

    const urgentCommentPayload = buildAssignmentPushPayload(
      {
        project: {
          name: "acme-app",
          slug: "acme-app",
          ownerEmail: "owner@example.com",
        },
        issue: {
          id: "iss_33",
          number: 33,
          title: "Checkout outage",
          body: "Original body",
        },
        comment: {
          id: "cmt_9",
          body: "Payments are failing now.",
        },
        reason: "updated",
        urgent: true,
      },
      1,
    );
    expect(urgentCommentPayload.title).toBe(
      "Urgent · acme-app · #33: Checkout outage",
    );
    expect(urgentCommentPayload.body).toBe("Payments are failing now.");
    expect(urgentCommentPayload.url).toBe(
      "/projects/acme-app/issues/33#comment-cmt_9",
    );
  });

  it("delivers pushes to active devices and prunes 410 Gone endpoints", async () => {
    const makeSubscriber = async (endpoint: string) => {
      const kp = (await crypto.subtle.generateKey(
        { name: "ECDH", namedCurve: "P-256" },
        true,
        ["deriveBits"],
      )) as CryptoKeyPair;
      const pub = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
      const auth = new Uint8Array(16);
      crypto.getRandomValues(auth);
      return {
        endpoint,
        user_email: "owner@example.com",
        p256dh: bytesToBase64Url(pub),
        auth: bytesToBase64Url(auth),
        user_agent: "test",
        created_at: 1000,
        updated_at: 1000,
      };
    };

    const activeSub = await makeSubscriber("https://fcm.googleapis.com/fcm/send/ok-1");
    const staleSub = await makeSubscriber("https://fcm.googleapis.com/fcm/send/gone-2");
    const subs = new Map([
      [activeSub.endpoint, activeSub],
      [staleSub.endpoint, staleSub],
    ]);
    const sysConfig = new Map<string, string>();

    const db = {
      prepare(sql: string) {
        let params: unknown[] = [];
        const stmt = {
          bind(...args: unknown[]) {
            params = args;
            return stmt;
          },
          async first() {
            if (sql.includes("FROM system_config")) {
              const val = sysConfig.get(String(params[0]));
              return val ? { value_json: val } : null;
            }
            return null;
          },
          async all() {
            if (sql.includes("FROM push_subscriptions")) {
              return { results: Array.from(subs.values()) };
            }
            if (sql.includes("FROM issues i")) {
              return {
                results: [
                  {
                    id: "iss_1",
                    project_id: "prj_1",
                    project_slug: "acme-app",
                    project_name: "acme-app",
                    number: 33,
                    title: "Approve update",
                    updated_at: 2000,
                    is_unread: 1,
                  },
                  {
                    id: "iss_2",
                    project_id: "prj_2",
                    project_slug: "beta-app",
                    project_name: "beta-app",
                    number: 4,
                    title: "Another issue",
                    updated_at: 1500,
                    is_unread: 1,
                  },
                ],
              };
            }
            return { results: [] };
          },
          async run() {
            if (sql.includes("INSERT OR IGNORE INTO system_config")) {
              const key = String(params[0]);
              if (!sysConfig.has(key)) sysConfig.set(key, String(params[1]));
            } else if (sql.includes("DELETE FROM push_subscriptions WHERE endpoint = ?")) {
              subs.delete(String(params[0]));
            }
            return { success: true };
          },
        };
        return stmt;
      },
      async batch(stmts: Array<{ run: () => Promise<unknown> }>) {
        const out = [];
        for (const s of stmts) out.push(await s.run());
        return out;
      },
    } as unknown as D1Database;

    const env = {
      DB: db,
      TOOL_SECRET: "test-secret-for-vapid-encryption",
    } as unknown as Env;

    const delivered: Array<{ url: string; encoding: string; auth: string }> = [];
    const res = await notifyUserAssignedPush(
      env,
      {
        project: {
          name: "acme-app",
          slug: "acme-app",
          ownerEmail: "owner@example.com",
        },
        issue: {
          id: "iss_1",
          number: 33,
          title: "Approve update",
          body: "Ready for your sign-off.",
        },
        reason: "opened",
      },
      async (url, init) => {
        const u = String(url);
        const headers = init?.headers as Record<string, string>;
        delivered.push({
          url: u,
          encoding: headers["Content-Encoding"],
          auth: headers.Authorization,
        });
        if (u.includes("gone-2")) {
          return new Response("gone", { status: 410 });
        }
        return new Response("", { status: 201 });
      },
    );

    expect(res).toEqual({ sent: 1, removed: 1, failed: 0 });
    expect(delivered).toHaveLength(2);
    expect(delivered[0].encoding).toBe("aes128gcm");
    expect(delivered[0].auth.startsWith("vapid t=")).toBe(true);
    expect(subs.has(activeSub.endpoint)).toBe(true);
    expect(subs.has(staleSub.endpoint)).toBe(false);
  });
});
