import { describe, expect, it } from "vitest";
import worker from "../worker/index";
import type { Env } from "../worker/types";
import { sha256Hex } from "../worker/lib/crypto";

interface MockUserRow {
  email: string;
  plan: string;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  subscription_status: string | null;
  current_period_start: number | null;
  current_period_end: number | null;
  custom_llm_run_limit: number | null;
  budget_exhausted_at: number | null;
  budget_exhausted_id: string | null;
}

const createMockD1 = (opts: {
  sessions: Map<string, { email: string; expires_at: number }>;
  users?: MockUserRow[];
  activeProjectCount?: number;
}) => {
  const users = opts.users ?? [];
  const activeProjectCount = opts.activeProjectCount ?? 0;

  const db = {
    prepare(sql: string) {
      const exec = (args: unknown[]) => ({
        async first() {
          if (sql.includes("FROM auth_sessions WHERE token_hash = ?")) {
            const session = opts.sessions.get(String(args[0]));
            return session
              ? {
                  token_hash: String(args[0]),
                  email: session.email,
                  expires_at: session.expires_at,
                }
              : null;
          }
          if (sql.includes("FROM users WHERE lower(email) = ?")) {
            const email = String(args[0]).toLowerCase();
            return users.find((u) => u.email.toLowerCase() === email) ?? null;
          }
          if (sql.includes("COUNT(*) AS cnt FROM projects WHERE lower(owner_email) = ?")) {
            return { cnt: activeProjectCount };
          }
          return null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          return { success: true };
        },
      });
      return {
        bind(...args: unknown[]) {
          return exec(args);
        },
        first() {
          return exec([]).first();
        },
        all() {
          return exec([]).all();
        },
        run() {
          return exec([]).run();
        },
      };
    },
  };

  return db as unknown as D1Database;
};

const makeEnv = (db: D1Database, overrides?: Partial<Env>): Env => ({
  DB: db,
  ASSETS: { fetch: () => Promise.resolve(new Response("ok")) } as unknown as Fetcher,
  AUTH_SECRET: "auth-secret-test",
  TOOL_SECRET: "tool-secret-test",
  ADMIN_EMAIL: "admin@example.com",
  BASE_URL: "https://declare.example.com",
  ...overrides,
});

describe("infra-only billing status API", () => {
  it("treats self-hosted instances (no STRIPE_SECRET_KEY) as unlimited", async () => {
    const rawSession = "sess-selfhost-1";
    const tokenHash = await sha256Hex(rawSession);
    const db = createMockD1({
      sessions: new Map([
        [tokenHash, { email: "alice@example.com", expires_at: Date.now() + 60_000 }],
      ]),
      activeProjectCount: 4,
    });
    const env = makeEnv(db, { STRIPE_SECRET_KEY: undefined });

    const res = await worker.fetch(
      new Request("https://declare.example.com/api/billing/status", {
        headers: { cookie: `declare_session=${rawSession}` },
      }),
      env,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.isUnlimited).toBe(true);
    expect(body.planName).toBe("Self-hosted");
    expect(body.maxActiveProjects).toBeNull();
    expect(body.allowCollaborators).toBe(true);
    expect(body.stripeConfigured).toBe(false);
  });

  it("enforces Free (1 project, no collaborators) vs Pro ($5/mo) when Stripe is configured", async () => {
    const freeSess = "sess-free-1";
    const proSess = "sess-pro-1";
    const freeHash = await sha256Hex(freeSess);
    const proHash = await sha256Hex(proSess);

    const db = createMockD1({
      sessions: new Map([
        [freeHash, { email: "free@example.com", expires_at: Date.now() + 60_000 }],
        [proHash, { email: "pro@example.com", expires_at: Date.now() + 60_000 }],
      ]),
      users: [
        {
          email: "pro@example.com",
          plan: "pro",
          stripe_customer_id: "cus_123",
          stripe_subscription_id: "sub_123",
          subscription_status: "active",
          current_period_start: Date.now() - 1000,
          current_period_end: Date.now() + 30 * 86_400_000,
          custom_llm_run_limit: null,
          budget_exhausted_at: null,
          budget_exhausted_id: null,
        },
      ],
      activeProjectCount: 1,
    });
    const env = makeEnv(db, { STRIPE_SECRET_KEY: "sk_test_123" });

    const freeRes = await worker.fetch(
      new Request("https://declare.example.com/api/billing/status", {
        headers: { cookie: `declare_session=${freeSess}` },
      }),
      env,
    );
    const freeJson = (await freeRes.json()) as Record<string, unknown>;
    expect(freeJson.plan).toBe("free");
    expect(freeJson.maxActiveProjects).toBe(1);
    expect(freeJson.allowCollaborators).toBe(false);
    expect(freeJson.stripeConfigured).toBe(true);

    // Free user trying to create a 2nd project receives 402
    const blockedRes = await worker.fetch(
      new Request("https://declare.example.com/api/projects", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `declare_session=${freeSess}`,
        },
        body: JSON.stringify({ name: "Second Project" }),
      }),
      env,
    );
    expect(blockedRes.status).toBe(402);

    const proRes = await worker.fetch(
      new Request("https://declare.example.com/api/billing/status", {
        headers: { cookie: `declare_session=${proSess}` },
      }),
      env,
    );
    const proJson = (await proRes.json()) as Record<string, unknown>;
    expect(proJson.plan).toBe("pro");
    expect(proJson.maxActiveProjects).toBeNull();
    expect(proJson.allowCollaborators).toBe(true);
  });
});
