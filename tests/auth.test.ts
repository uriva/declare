import { afterEach, describe, expect, it } from "vitest";
import worker from "../worker/index";
import type { Env } from "../worker/types";
import {
  isProjectOwner,
  isValidEmail,
  normalizeEmail,
  sanitizeNextPath,
} from "../worker/lib/auth";
import {
  generateLoginCode,
  hashLoginCode,
  isValidLoginCode,
  normalizeLoginCode,
} from "../worker/lib/crypto";

interface LoginCodeRow {
  id: string;
  email: string;
  code_hash: string;
  attempts: number;
  expires_at: number;
  used_at: number | null;
  created_at: number;
}

interface SessionRow {
  token_hash: string;
  label: string;
  email: string;
  created_at: number;
  expires_at: number;
}

const createAuthMockD1 = () => {
  const loginCodes = new Map<string, LoginCodeRow>();
  const magicRequests = new Map<string, { id: string; email: string; created_at: number }>();
  const sessions = new Map<string, SessionRow>();
  const users = new Map<string, { email: string; created_at: number; last_login_at: number; last_active_at: number }>();

  const db = {
    prepare(sql: string) {
      const exec = (args: unknown[]) => ({
        async first() {
          if (sql.includes("SELECT COUNT(*) AS cnt FROM magic_link_requests")) {
            const email = String(args[0]);
            const cutoff = Number(args[1]);
            const cnt = Array.from(magicRequests.values()).filter(
              (r) => r.email === email && r.created_at >= cutoff,
            ).length;
            return { cnt };
          }
          if (sql.includes("FROM auth_sessions WHERE token_hash = ?")) {
            const row = sessions.get(String(args[0]));
            return row ? { ...row } : null;
          }
          return null;
        },
        async all() {
          if (sql.includes("FROM auth_login_codes")) {
            const email = String(args[0]);
            const now = Number(args[1]);
            const rows = Array.from(loginCodes.values())
              .filter(
                (r) =>
                  r.email === email &&
                  r.used_at === null &&
                  r.expires_at > now,
              )
              .sort((a, b) => b.created_at - a.created_at)
              .slice(0, 10)
              .map((r) => ({ ...r }));
            return { results: rows };
          }
          return { results: [] };
        },
        async run() {
          if (sql.includes("DELETE FROM magic_link_requests WHERE created_at < ?")) {
            const cutoff = Number(args[0]);
            for (const [id, r] of magicRequests.entries()) {
              if (r.created_at < cutoff) magicRequests.delete(id);
            }
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.includes("INSERT INTO magic_link_requests")) {
            magicRequests.set(String(args[0]), {
              id: String(args[0]),
              email: String(args[1]),
              created_at: Number(args[2]),
            });
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.includes("DELETE FROM auth_login_codes WHERE expires_at < ?")) {
            const cutoff = Number(args[0]);
            for (const [id, r] of loginCodes.entries()) {
              if (r.expires_at < cutoff) loginCodes.delete(id);
            }
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.includes("INSERT INTO auth_login_codes")) {
            const row: LoginCodeRow = {
              id: String(args[0]),
              email: String(args[1]),
              code_hash: String(args[2]),
              attempts: Number(args[3]),
              expires_at: Number(args[4]),
              used_at: args[5] == null ? null : Number(args[5]),
              created_at: Number(args[6]),
            };
            loginCodes.set(row.id, row);
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.includes("DELETE FROM auth_login_codes WHERE id = ?")) {
            const deleted = loginCodes.delete(String(args[0]));
            return { success: true, meta: { changes: deleted ? 1 : 0 } };
          }
          if (
            sql.includes("UPDATE auth_login_codes") &&
            sql.includes("SET used_at = ?") &&
            sql.includes("WHERE id = ?")
          ) {
            const [usedAt, id, now, maxAttempts] = [
              Number(args[0]),
              String(args[1]),
              Number(args[2]),
              Number(args[3]),
            ];
            const row = loginCodes.get(id);
            if (
              row &&
              row.used_at === null &&
              row.expires_at > now &&
              row.attempts < maxAttempts
            ) {
              row.used_at = usedAt;
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          }
          if (
            sql.includes("UPDATE auth_login_codes") &&
            sql.includes("SET used_at = ?") &&
            sql.includes("WHERE email = ?")
          ) {
            const usedAt = Number(args[0]);
            const email = String(args[1]);
            let changes = 0;
            for (const row of loginCodes.values()) {
              if (row.email === email && row.used_at === null) {
                row.used_at = usedAt;
                changes++;
              }
            }
            return { success: true, meta: { changes } };
          }
          if (
            sql.includes("UPDATE auth_login_codes") &&
            sql.includes("SET attempts = attempts + 1")
          ) {
            const [email, now, maxAttempts] = [
              String(args[0]),
              Number(args[1]),
              Number(args[2]),
            ];
            let changes = 0;
            for (const row of loginCodes.values()) {
              if (
                row.email === email &&
                row.used_at === null &&
                row.expires_at > now &&
                row.attempts < maxAttempts
              ) {
                row.attempts += 1;
                changes++;
              }
            }
            return { success: true, meta: { changes } };
          }
          if (sql.includes("INSERT OR IGNORE INTO users")) {
            const email = String(args[0]);
            const existed = users.has(email);
            if (!existed) {
              users.set(email, {
                email,
                created_at: Number(args[1]),
                last_login_at: Number(args[2]),
                last_active_at: Number(args[3]),
              });
            }
            return { success: true, meta: { changes: existed ? 0 : 1 } };
          }
          if (sql.includes("UPDATE users SET last_login_at")) {
            const row = users.get(String(args[2]));
            if (row) {
              row.last_login_at = Number(args[0]);
              row.last_active_at = Number(args[1]);
            }
            return { success: true, meta: { changes: row ? 1 : 0 } };
          }
          if (sql.includes("INSERT INTO auth_sessions")) {
            const row: SessionRow = {
              token_hash: String(args[0]),
              label: String(args[1]),
              email: String(args[2]),
              created_at: Number(args[3]),
              expires_at: Number(args[4]),
            };
            sessions.set(row.token_hash, row);
            return { success: true, meta: { changes: 1 } };
          }
          return { success: true, meta: { changes: 0 } };
        },
      });
      return {
        bind: (...args: unknown[]) => exec(args),
        first: () => exec([]).first(),
        all: () => exec([]).all(),
        run: () => exec([]).run(),
      };
    },
  };

  return {
    db: db as unknown as D1Database,
    loginCodes,
    sessions,
    users,
  };
};

const makeAuthEnv = (db: D1Database, overrides?: Partial<Env>): Env => ({
  DB: db,
  ASSETS: { fetch: () => Promise.resolve(new Response("ok")) } as unknown as Fetcher,
  AUTH_SECRET: "auth-secret-test-xyz",
  TOOL_SECRET: "tool-secret-test-xyz",
  FORWARD_EMAIL_API_KEY: "ZmFrZV9rZXk6",
  EMAIL_FROM: "declare <no-reply@example.com>",
  BASE_URL: "https://declare.example.com",
  ...overrides,
});

const extractSessionCookie = (res: Response): string | null => {
  const header = res.headers.get("set-cookie");
  if (!header) return null;
  const match = /declare_session=([^;]+)/.exec(header);
  return match ? `declare_session=${match[1]}` : null;
};

describe("auth helpers", () => {
  it("normalizes and validates email addresses", () => {
    expect(normalizeEmail("  Owner@Example.COM ")).toBe("owner@example.com");
    expect(isValidEmail("alice@domain.co")).toBe(true);
    expect(isValidEmail("bad-email")).toBe(false);
    expect(isValidEmail("alice@")).toBe(false);
    expect(isValidEmail("")).toBe(false);
  });

  it("sanitizes post-login redirect paths safely", () => {
    expect(sanitizeNextPath(undefined)).toBe("/");
    expect(sanitizeNextPath("/projects/acme-app/issues/5")).toBe(
      "/projects/acme-app/issues/5",
    );
    expect(
      sanitizeNextPath("/projects/acme-app/issues/5#comment-cmt_123"),
    ).toBe("/projects/acme-app/issues/5#comment-cmt_123");

    // Reject open redirects, protocol-relative, auth loops, and header injection
    expect(sanitizeNextPath("https://evil.example/phish")).toBe("/");
    expect(sanitizeNextPath("//evil.example/phish")).toBe("/");
    expect(sanitizeNextPath("/\\evil.example")).toBe("/");
    expect(sanitizeNextPath("/auth/magic?token=abc")).toBe("/");
    expect(sanitizeNextPath("/api/projects")).toBe("/");
    expect(sanitizeNextPath("/tools/claire/foo")).toBe("/");
    expect(sanitizeNextPath("/projects/a\r\nSet-Cookie: x=1")).toBe("/");
  });

  it("enforces case-insensitive project ownership checks", () => {
    expect(isProjectOwner("Owner@example.com", "owner@example.com")).toBe(
      true,
    );
    expect(isProjectOwner("owner@example.com", "other@example.com")).toBe(
      false,
    );
  });

  it("generates, normalizes, validates, and hashes 6-digit login codes", async () => {
    for (let i = 0; i < 20; i++) {
      const code = generateLoginCode();
      expect(code).toMatch(/^\d{6}$/);
      expect(isValidLoginCode(code)).toBe(true);
    }

    expect(normalizeLoginCode(" 123-456 ")).toBe("123456");
    expect(isValidLoginCode("123 456")).toBe(true);
    expect(isValidLoginCode("123-456")).toBe(true);
    expect(isValidLoginCode("12345")).toBe(false);
    expect(isValidLoginCode("1234567")).toBe(false);
    expect(isValidLoginCode("12ab56")).toBe(false);
    expect(isValidLoginCode("")).toBe(false);

    const h1 = await hashLoginCode("sec", "Alice@Example.com ", "123 456");
    const h2 = await hashLoginCode("sec", "alice@example.com", "123-456");
    const hOtherCode = await hashLoginCode("sec", "alice@example.com", "123457");
    const hOtherEmail = await hashLoginCode("sec", "bob@example.com", "123456");
    const hOtherSecret = await hashLoginCode("sec2", "alice@example.com", "123456");
    expect(h1).toBe(h2);
    expect(h1).not.toBe(hOtherCode);
    expect(h1).not.toBe(hOtherEmail);
    expect(h1).not.toBe(hOtherSecret);
  });
});

describe("sign-in with magic link and 6-digit code", () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it("sends both magic link and 6-digit code, verifies code once, sets session cookie, and rejects replay", async () => {
    const { db, loginCodes } = createAuthMockD1();
    const env = makeAuthEnv(db);
    const sentEmails: Array<{ to: string; subject: string; text: string; html: string }> = [];

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      sentEmails.push(JSON.parse(String(init?.body)));
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const reqRes = await worker.fetch(
      new Request("https://declare.example.com/api/auth/request-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "Alice@Example.com",
          next: "/projects/acme/issues/2",
        }),
      }),
      env,
    );
    expect(reqRes.status).toBe(200);
    expect(await reqRes.json()).toEqual({ ok: true, email: "alice@example.com" });
    expect(sentEmails).toHaveLength(1);

    const sent = sentEmails[0];
    const codeMatch = /Code:\s*(\d{6})/.exec(sent.text);
    expect(codeMatch).not.toBeNull();
    const code = codeMatch![1];
    expect(sent.subject).toContain(code);
    expect(sent.html).toContain(code);
    expect(sent.text).toContain("https://declare.example.com/auth/magic?token=");
    expect(sent.html).toContain("https://declare.example.com/auth/magic?token=");

    // Only HMAC hash is stored in DB, never plaintext code
    expect(loginCodes.size).toBe(1);
    const storedCode = Array.from(loginCodes.values())[0];
    expect(storedCode.code_hash).not.toBe(code);
    expect(storedCode.email).toBe("alice@example.com");

    // Verify code (even formatted with spaces/dashes)
    const formattedCode = `${code.slice(0, 3)}-${code.slice(3)}`;
    const verifyRes = await worker.fetch(
      new Request("https://declare.example.com/api/auth/verify-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "Alice@Example.com",
          code: ` ${formattedCode} `,
          next: "/projects/acme/issues/2",
        }),
      }),
      env,
    );
    expect(verifyRes.status).toBe(200);
    expect(await verifyRes.json()).toEqual({
      ok: true,
      email: "alice@example.com",
      next: "/projects/acme/issues/2",
    });

    const cookie = extractSessionCookie(verifyRes);
    expect(cookie).toBeTruthy();

    // Session works on /api/auth/me
    const meRes = await worker.fetch(
      new Request("https://declare.example.com/api/auth/me", {
        headers: { cookie: cookie! },
      }),
      env,
    );
    expect(meRes.status).toBe(200);
    expect(await meRes.json()).toEqual({
      authenticated: true,
      email: "alice@example.com",
      analytics: null,
    });

    // Replay of the same code fails
    const replayRes = await worker.fetch(
      new Request("https://declare.example.com/api/auth/verify-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "alice@example.com", code }),
      }),
      env,
    );
    expect(replayRes.status).toBe(401);
  });

  it("increments attempts and locks out after 5 wrong guesses", async () => {
    const { db } = createAuthMockD1();
    const env = makeAuthEnv(db);
    let sentCode = "";

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as { text: string };
      sentCode = /Code:\s*(\d{6})/.exec(payload.text)![1];
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    await worker.fetch(
      new Request("https://declare.example.com/api/auth/request-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "bob@example.com" }),
      }),
      env,
    );
    const wrongCode = sentCode === "000000" ? "111111" : "000000";

    for (let i = 1; i <= 4; i++) {
      const res = await worker.fetch(
        new Request("https://declare.example.com/api/auth/verify-code", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: "bob@example.com", code: wrongCode }),
        }),
        env,
      );
      expect(res.status).toBe(401);
    }

    // 5th wrong guess triggers lockout
    const fifth = await worker.fetch(
      new Request("https://declare.example.com/api/auth/verify-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "bob@example.com", code: wrongCode }),
      }),
      env,
    );
    expect(fifth.status).toBe(429);

    // Even the real code is rejected after lockout
    const realAfterLockout = await worker.fetch(
      new Request("https://declare.example.com/api/auth/verify-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "bob@example.com", code: sentCode }),
      }),
      env,
    );
    expect(realAfterLockout.status).toBe(429);
  });

  it("rejects malformed and expired codes", async () => {
    const { db, loginCodes } = createAuthMockD1();
    const env = makeAuthEnv(db);

    const malformed = await worker.fetch(
      new Request("https://declare.example.com/api/auth/verify-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "carol@example.com", code: "123" }),
      }),
      env,
    );
    expect(malformed.status).toBe(400);

    const expiredHash = await hashLoginCode(
      env.AUTH_SECRET,
      "carol@example.com",
      "654321",
    );
    loginCodes.set("alc_expired", {
      id: "alc_expired",
      email: "carol@example.com",
      code_hash: expiredHash,
      attempts: 0,
      expires_at: Date.now() - 1000,
      used_at: null,
      created_at: Date.now() - 60_000,
    });

    const expired = await worker.fetch(
      new Request("https://declare.example.com/api/auth/verify-code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "carol@example.com", code: "654321" }),
      }),
      env,
    );
    expect(expired.status).toBe(401);
  });

  it("cleans up stored login code if email sending fails", async () => {
    const { db, loginCodes } = createAuthMockD1();
    const env = makeAuthEnv(db);

    globalThis.fetch = (async () =>
      new Response("upstream failure", { status: 500 })) as typeof fetch;

    const res = await worker.fetch(
      new Request("https://declare.example.com/api/auth/request-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "dave@example.com" }),
      }),
      env,
    );
    expect(res.status).toBe(502);
    expect(loginCodes.size).toBe(0);
  });

  it("still authenticates via magic link and redirects to sanitized next path", async () => {
    const { db } = createAuthMockD1();
    const env = makeAuthEnv(db);
    let magicUrl = "";

    globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      const payload = JSON.parse(String(init?.body)) as { text: string };
      const match = /(https:\/\/declare\.example\.com\/auth\/magic\?\S+)/.exec(
        payload.text,
      );
      magicUrl = match![1];
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    await worker.fetch(
      new Request("https://declare.example.com/api/auth/request-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: "eve@example.com",
          next: "/projects/demo/issues/7",
        }),
      }),
      env,
    );

    const magicRes = await worker.fetch(new Request(magicUrl), env);
    expect(magicRes.status).toBe(302);
    expect(magicRes.headers.get("location")).toBe("/projects/demo/issues/7");
    const cookie = extractSessionCookie(magicRes);
    expect(cookie).toBeTruthy();

    const meRes = await worker.fetch(
      new Request("https://declare.example.com/api/auth/me", {
        headers: { cookie: cookie! },
      }),
      env,
    );
    expect(await meRes.json()).toEqual({
      authenticated: true,
      email: "eve@example.com",
      analytics: null,
    });
  });
});
