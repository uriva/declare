import { afterEach, describe, expect, it, vi } from "vitest";
import worker from "../worker/index";
import type { Env } from "../worker/types";
import {
  claimProjectWatcher,
  listConnectedAgentWatchers,
  releaseProjectWatcher,
  WATCHER_ONLINE_TTL_MS,
  WATCHER_RECONNECT_COOLDOWN_MS,
} from "../worker/lib/controlPlane";
import { sha256Hex } from "../worker/lib/crypto";
import { trackEvent } from "../src/lib/analytics";

interface CapturedEvent {
  api_key: string;
  event: string;
  distinct_id: string;
  properties: Record<string, unknown>;
}

interface ProjectRow {
  id: string;
  slug: string;
  name: string;
  owner_email: string;
  status: "active" | "paused" | "killed";
  repo_slug: string | null;
  github_webhook_secret: string;
  max_open_issues: number;
  max_human_issues: number;
  created_at: number;
  updated_at: number;
}

interface WatcherStateRow {
  project_id: string;
  active_watcher_id: string | null;
  active_watcher_label: string | null;
  connected_at: number | null;
  last_seen_at: number | null;
  acked_event_id: number;
}

const createFunnelMockD1 = async (opts?: {
  ownerEmail?: string;
  projects?: ProjectRow[];
}) => {
  const ownerEmail = opts?.ownerEmail ?? "alice@example.com";
  const sessionToken = "sess_test_token_123";
  const sessionHash = await sha256Hex(sessionToken);

  const projects = new Map<string, ProjectRow>(
    (opts?.projects ?? []).map((p) => [p.id, { ...p }]),
  );
  const watcherStates = new Map<string, WatcherStateRow>();
  const apiTokens: Array<{
    id: string;
    user_email: string;
    project_id: string | null;
    name: string;
    scope: string;
  }> = [];

  const db = {
    prepare(sql: string) {
      const exec = (args: unknown[]) => ({
        async first() {
          if (sql.includes("FROM auth_sessions WHERE token_hash = ?")) {
            if (String(args[0]) === sessionHash) {
              return {
                token_hash: sessionHash,
                label: "test",
                email: ownerEmail,
                created_at: Date.now() - 1000,
                expires_at: Date.now() + 60_000,
              };
            }
            return null;
          }
          if (sql.includes("SELECT COUNT(*) AS cnt FROM magic_link_requests")) {
            return { cnt: 0 };
          }
          if (sql.includes("SELECT COUNT(*) AS cnt FROM projects WHERE lower(owner_email) = ? AND status = 'active'")) {
            const email = String(args[0]).toLowerCase();
            const cnt = Array.from(projects.values()).filter(
              (p) => p.owner_email.toLowerCase() === email && p.status === "active",
            ).length;
            return { cnt };
          }
          if (sql.includes("FROM projects WHERE id = ? OR slug = ?")) {
            const key = String(args[0]);
            for (const p of projects.values()) {
              if (p.id === key || p.slug === key) return { ...p };
            }
            return null;
          }
          if (sql.includes("FROM user_billing")) {
            return null;
          }
          if (
            sql.includes("INSERT INTO project_agent_state") &&
            sql.includes("ON CONFLICT(project_id)") &&
            sql.includes("RETURNING *")
          ) {
            const pid = String(args[0]);
            const wid = String(args[1]);
            const label = String(args[2]);
            const connectedAt = Number(args[3]);
            const lastSeenAt = Number(args[4]);
            const sameWatcherCutoff = Number(args[5]);
            const staleCutoff = Number(args[6]);
            const takeoverFlag = Number(args[7]);
            const prev = watcherStates.get(pid);
            if (!prev) {
              const row = {
                project_id: pid,
                active_watcher_id: wid,
                active_watcher_label: label,
                connected_at: connectedAt,
                last_seen_at: lastSeenAt,
                acked_event_id: 0,
              };
              watcherStates.set(pid, row);
              return { ...row };
            }
            const canClaim =
              prev.active_watcher_id === null ||
              prev.active_watcher_id === wid ||
              prev.last_seen_at === null ||
              prev.last_seen_at < staleCutoff ||
              takeoverFlag === 1;
            if (!canClaim) return null;
            const nextConnectedAt =
              prev.active_watcher_id === wid &&
              prev.connected_at !== null &&
              prev.last_seen_at !== null &&
              prev.last_seen_at >= sameWatcherCutoff
                ? prev.connected_at
                : connectedAt;
            const row = {
              project_id: pid,
              active_watcher_id: wid,
              active_watcher_label: label,
              connected_at: nextConnectedAt,
              last_seen_at: lastSeenAt,
              acked_event_id: prev.acked_event_id,
            };
            watcherStates.set(pid, row);
            return { ...row };
          }
          if (sql.includes("FROM project_agent_state WHERE project_id = ?")) {
            const row = watcherStates.get(String(args[0]));
            return row ? { ...row } : null;
          }
          if (sql.includes("SELECT COALESCE(MAX(id), 0) AS latest FROM wake_events")) {
            return { latest: 0 };
          }
          return null;
        },
        async all() {
          if (sql.includes("FROM wake_events")) {
            return { results: [] };
          }
          return { results: [] };
        },
        async run() {
          if (sql.includes("INSERT INTO api_tokens")) {
            apiTokens.push({
              id: String(args[0]),
              user_email: String(args[1]),
              project_id: args[2] == null ? null : String(args[2]),
              name: String(args[3]),
              scope: String(args[6]),
            });
            return { success: true, meta: { changes: 1 } };
          }
          if (
            sql.includes("INSERT INTO project_agent_state") &&
            sql.includes("active_watcher_id")
          ) {
            const pid = String(args[0]);
            const prev = watcherStates.get(pid);
            watcherStates.set(pid, {
              project_id: pid,
              active_watcher_id: String(args[1]),
              active_watcher_label: String(args[2]),
              connected_at: Number(args[3]),
              last_seen_at: Number(args[4]),
              acked_event_id: prev?.acked_event_id ?? Number(args[5]),
            });
            return { success: true, meta: { changes: 1 } };
          }
          if (sql.includes("SET active_watcher_id = NULL")) {
            const pid = String(args[0]);
            const wid = args[1] != null ? String(args[1]) : null;
            const row = watcherStates.get(pid);
            if (row && (wid === null || row.active_watcher_id === wid)) {
              row.active_watcher_id = null;
              row.active_watcher_label = null;
              row.connected_at = null;
              row.last_seen_at = null;
              return { success: true, meta: { changes: 1 } };
            }
            return { success: true, meta: { changes: 0 } };
          }
          return { success: true, meta: { changes: 1 } };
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
    sessionCookie: `declare_session=${sessionToken}`,
    watcherStates,
    apiTokens,
  };
};

const makeEnv = (db: D1Database, overrides?: Partial<Env>): Env =>
  ({
    DB: db,
    ASSETS: {
      fetch: async () => new Response("Not Found", { status: 404 }),
    } as unknown as Fetcher,
    AUTH_SECRET: "test-auth-secret",
    FORWARD_EMAIL_API_KEY: "test-forward-email-key",
    STRIPE_SECRET_KEY: "sk_test_123",
    POSTHOG_PROJECT_TOKEN: "phc_test_funnel",
    POSTHOG_HOST: "https://analytics.example.com",
    APP_BASE_URL: "https://declare.example.com",
    ...overrides,
  }) as unknown as Env;

const createExecutionCtx = () => {
  const pending: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise);
    },
    passThroughOnException() {},
    props: {},
  } as unknown as ExecutionContext;
  return {
    ctx,
    flush: async () => {
      await Promise.all(pending);
    },
  };
};

describe("agent_connected deduplication & funnel analytics", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("claimProjectWatcher distinguishes transient reconnects from new watcher sessions", async () => {
    const { db } = await createFunnelMockD1();
    const t0 = 1_700_000_000_000;

    // 1. Initial connection -> new connection
    const first = await claimProjectWatcher(db, {
      projectId: "prj_1",
      watcherId: "host-a-prj_1",
      label: "laptop",
      now: t0,
    });
    expect(first.claimed).toBe(true);
    expect(first.isNewConnection).toBe(true);

    // 2. Same watcher renewing within active TTL (25s SSE reconnect cycle) -> NOT a new connection
    const renew = await claimProjectWatcher(db, {
      projectId: "prj_1",
      watcherId: "host-a-prj_1",
      label: "laptop",
      now: t0 + 10_000,
    });
    expect(renew.claimed).toBe(true);
    expect(renew.isNewConnection).toBe(false);
    expect(renew.state.connectedAt).toBe(t0);

    // 3. Another watcher rejected without takeover while lease is active
    const blocked = await claimProjectWatcher(db, {
      projectId: "prj_1",
      watcherId: "host-b-prj_1",
      label: "desktop",
      now: t0 + 12_000,
    });
    expect(blocked.claimed).toBe(false);
    expect(blocked.isNewConnection).toBe(false);

    // 4. Another watcher taking over -> new connection
    const tTakeover = t0 + 15_000;
    const takeover = await claimProjectWatcher(db, {
      projectId: "prj_1",
      watcherId: "host-b-prj_1",
      label: "desktop",
      takeover: true,
      now: tTakeover,
    });
    expect(takeover.claimed).toBe(true);
    expect(takeover.isNewConnection).toBe(true);
    expect(takeover.state.connectedAt).toBe(tTakeover);

    // 5. Same watcher reconnecting after brief drop/backoff past WATCHER_ONLINE_TTL_MS
    //    but within WATCHER_RECONNECT_COOLDOWN_MS -> NOT a new connection
    const tShortDrop = tTakeover + WATCHER_ONLINE_TTL_MS + 1_000;
    expect(await listConnectedAgentWatchers(db, "prj_1", tShortDrop)).toHaveLength(0);
    const afterShortDrop = await claimProjectWatcher(db, {
      projectId: "prj_1",
      watcherId: "host-b-prj_1",
      label: "desktop",
      now: tShortDrop,
    });
    expect(afterShortDrop.claimed).toBe(true);
    expect(afterShortDrop.isNewConnection).toBe(false);
    expect(afterShortDrop.state.connectedAt).toBe(tTakeover);

    // 6. Same watcher reconnecting after full reconnect cooldown elapsed -> new connection
    const tAfterCooldown = tShortDrop + WATCHER_RECONNECT_COOLDOWN_MS + 1_000;
    const afterCooldown = await claimProjectWatcher(db, {
      projectId: "prj_1",
      watcherId: "host-b-prj_1",
      label: "desktop",
      now: tAfterCooldown,
    });
    expect(afterCooldown.claimed).toBe(true);
    expect(afterCooldown.isNewConnection).toBe(true);
    expect(afterCooldown.state.connectedAt).toBe(tAfterCooldown);

    // 7. A different watcher claiming after WATCHER_ONLINE_TTL_MS without --takeover -> new connection
    const tOtherClaim = tAfterCooldown + WATCHER_ONLINE_TTL_MS + 1_000;
    const otherAfterOnlineTtl = await claimProjectWatcher(db, {
      projectId: "prj_1",
      watcherId: "host-c-prj_1",
      label: "workstation",
      now: tOtherClaim,
    });
    expect(otherAfterOnlineTtl.claimed).toBe(true);
    expect(otherAfterOnlineTtl.isNewConnection).toBe(true);

    // 8. Explicit release followed immediately by reconnect -> new connection
    expect(await releaseProjectWatcher(db, "prj_1", "host-c-prj_1")).toBe(true);
    const afterRelease = await claimProjectWatcher(db, {
      projectId: "prj_1",
      watcherId: "host-c-prj_1",
      label: "workstation",
      now: tOtherClaim + 1_000,
    });
    expect(afterRelease.claimed).toBe(true);
    expect(afterRelease.isNewConnection).toBe(true);
  });

  it("SSE /events/stream ignores transient stream closes/aborts and only re-emits agent_connected after explicit disconnect or takeover", async () => {
    const captured: CapturedEvent[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://analytics.example.com/capture/") {
        captured.push(JSON.parse(String(init?.body)) as CapturedEvent);
        return new Response(JSON.stringify({ status: 1 }), { status: 200 });
      }
      return new Response("unexpected", { status: 500 });
    });

    const now = Date.now();
    const { db, sessionCookie, watcherStates } = await createFunnelMockD1({
      projects: [
        {
          id: "prj_1",
          slug: "alpha",
          name: "Alpha",
          owner_email: "alice@example.com",
          status: "active",
          repo_slug: null,
          github_webhook_secret: "whsec",
          max_open_issues: 30,
          max_human_issues: 3,
          created_at: now,
          updated_at: now,
        },
      ],
    });
    const env = makeEnv(db);
    const { ctx, flush } = createExecutionCtx();

    // 1. First SSE connection by watcher-a -> emits agent_connected (#1)
    const res1 = await worker.fetch(
      new Request(
        "https://declare.example.com/api/projects/prj_1/events/stream?watcherId=watcher-a&watcherLabel=laptop",
        { headers: { Cookie: sessionCookie } },
      ),
      env,
      ctx,
    );
    expect(res1.status).toBe(200);
    const reader1 = res1.body!.getReader();
    await reader1.read(); // read initial `event: connected`

    // 2. Transient SSE stream cancel (e.g. edge reset / NAT drop before 25s window)
    //    must NOT wipe active_watcher_id
    await reader1.cancel();
    expect(watcherStates.get("prj_1")?.active_watcher_id).toBe("watcher-a");

    // 3. Immediate reconnect by watcher-a after transient drop -> NO duplicate agent_connected
    const abortCtrl = new AbortController();
    const res2 = await worker.fetch(
      new Request(
        "https://declare.example.com/api/projects/prj_1/events/stream?watcherId=watcher-a&watcherLabel=laptop",
        { headers: { Cookie: sessionCookie }, signal: abortCtrl.signal },
      ),
      env,
      ctx,
    );
    expect(res2.status).toBe(200);
    const reader2 = res2.body!.getReader();
    await reader2.read();

    // 4. Aborted client request must also NOT release the watcher lease
    abortCtrl.abort();
    await reader2.cancel();
    expect(watcherStates.get("prj_1")?.active_watcher_id).toBe("watcher-a");

    const res3 = await worker.fetch(
      new Request(
        "https://declare.example.com/api/projects/prj_1/events/stream?watcherId=watcher-a&watcherLabel=laptop",
        { headers: { Cookie: sessionCookie } },
      ),
      env,
      ctx,
    );
    expect(res3.status).toBe(200);
    const reader3 = res3.body!.getReader();
    await reader3.read();
    await reader3.cancel();

    // 5. Explicit POST /events/disconnect DOES release active_watcher_id
    const disconnectRes = await worker.fetch(
      new Request(
        "https://declare.example.com/api/projects/prj_1/events/disconnect",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: sessionCookie,
          },
          body: JSON.stringify({ watcherId: "watcher-a" }),
        },
      ),
      env,
      ctx,
    );
    expect(disconnectRes.status).toBe(200);
    expect(watcherStates.get("prj_1")?.active_watcher_id).toBeNull();

    // 6. Reconnect after explicit disconnect DOES emit agent_connected (#2)
    const res4 = await worker.fetch(
      new Request(
        "https://declare.example.com/api/projects/prj_1/events/stream?watcherId=watcher-a&watcherLabel=laptop",
        { headers: { Cookie: sessionCookie } },
      ),
      env,
      ctx,
    );
    expect(res4.status).toBe(200);
    const reader4 = res4.body!.getReader();
    await reader4.read();

    // 7. Takeover by a different watcher DOES emit agent_connected (#3)
    const res5 = await worker.fetch(
      new Request(
        "https://declare.example.com/api/projects/prj_1/events/stream?watcherId=watcher-b&watcherLabel=desktop&takeover=true",
        { headers: { Cookie: sessionCookie } },
      ),
      env,
      ctx,
    );
    expect(res5.status).toBe(200);
    const reader5 = res5.body!.getReader();
    await reader5.read();

    await Promise.all([reader4.cancel(), reader5.cancel()]);
    await flush();

    const connectedEvents = captured.filter((e) => e.event === "agent_connected");
    expect(connectedEvents).toHaveLength(3);
    expect(connectedEvents[0]).toMatchObject({
      distinct_id: "alice@example.com",
      event: "agent_connected",
      properties: { project_id: "prj_1" },
    });
  });

  it("emits magic_link_requested, install_script_downloaded, api_token_created, project_limit_reached, and checkout_started", async () => {
    const captured: CapturedEvent[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
      if (url === "https://analytics.example.com/capture/") {
        captured.push(JSON.parse(String(init?.body)) as CapturedEvent);
        return new Response(JSON.stringify({ status: 1 }), { status: 200 });
      }
      if (url.includes("forwardemail.net")) {
        return new Response(JSON.stringify({ id: "msg_1" }), { status: 200 });
      }
      if (url.includes("api.stripe.com/v1/checkout/sessions")) {
        return new Response(
          JSON.stringify({ id: "cs_test_1", url: "https://checkout.stripe.com/c/pay/cs_test_1" }),
          { status: 200 },
        );
      }
      return new Response("unexpected", { status: 500 });
    });

    const now = Date.now();
    const { db, sessionCookie } = await createFunnelMockD1({
      projects: [
        {
          id: "prj_active",
          slug: "active-one",
          name: "Active One",
          owner_email: "alice@example.com",
          status: "active",
          repo_slug: null,
          github_webhook_secret: "whsec_1",
          max_open_issues: 30,
          max_human_issues: 3,
          created_at: now,
          updated_at: now,
        },
        {
          id: "prj_paused",
          slug: "paused-two",
          name: "Paused Two",
          owner_email: "alice@example.com",
          status: "paused",
          repo_slug: null,
          github_webhook_secret: "whsec_2",
          max_open_issues: 30,
          max_human_issues: 3,
          created_at: now,
          updated_at: now,
        },
      ],
    });
    const env = makeEnv(db);
    const { ctx, flush } = createExecutionCtx();

    // 1. magic_link_requested
    const magicRes = await worker.fetch(
      new Request("https://declare.example.com/api/auth/request-link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: "Alice@Example.com" }),
      }),
      env,
      ctx,
    );
    expect(magicRes.status).toBe(200);

    // 2. install_script_downloaded (unix with hashed IP, windows anonymous)
    const testIp = "198.51.100.42";
    const unixRes = await worker.fetch(
      new Request("https://declare.example.com/install.sh", {
        headers: { "CF-Connecting-IP": testIp },
      }),
      env,
      ctx,
    );
    expect(unixRes.status).toBe(200);

    const winRes = await worker.fetch(
      new Request("https://declare.example.com/install.ps1"),
      env,
      ctx,
    );
    expect(winRes.status).toBe(200);

    // 3. api_token_created
    const tokenRes = await worker.fetch(
      new Request("https://declare.example.com/api/tokens", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: sessionCookie,
        },
        body: JSON.stringify({ name: "My CLI", scope: "agent" }),
      }),
      env,
      ctx,
    );
    expect(tokenRes.status).toBe(201);

    // 4a. project_limit_reached (create_project)
    const createLimitRes = await worker.fetch(
      new Request("https://declare.example.com/api/projects", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: sessionCookie,
        },
        body: JSON.stringify({ name: "Second Project" }),
      }),
      env,
      ctx,
    );
    expect(createLimitRes.status).toBe(402);

    // 4b. project_limit_reached (invite_collaborator)
    const inviteLimitRes = await worker.fetch(
      new Request("https://declare.example.com/api/projects/prj_active/members", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: sessionCookie,
        },
        body: JSON.stringify({ email: "bob@example.com", role: "member" }),
      }),
      env,
      ctx,
    );
    expect(inviteLimitRes.status).toBe(402);

    // 4c. project_limit_reached (resume_project)
    const resumeLimitRes = await worker.fetch(
      new Request("https://declare.example.com/api/projects/prj_paused/settings", {
        method: "PATCH",
        headers: {
          "Content-Type": "application/json",
          Cookie: sessionCookie,
        },
        body: JSON.stringify({ status: "active" }),
      }),
      env,
      ctx,
    );
    expect(resumeLimitRes.status).toBe(402);

    // 5. checkout_started
    const checkoutRes = await worker.fetch(
      new Request("https://declare.example.com/api/billing/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Cookie: sessionCookie,
        },
        body: JSON.stringify({ plan: "pro" }),
      }),
      env,
      ctx,
    );
    expect(checkoutRes.status).toBe(200);

    await flush();

    expect(captured.map((e) => e.event)).toEqual([
      "magic_link_requested",
      "install_script_downloaded",
      "install_script_downloaded",
      "api_token_created",
      "project_limit_reached",
      "project_limit_reached",
      "project_limit_reached",
      "checkout_started",
    ]);

    expect(captured[0]).toMatchObject({
      distinct_id: "alice@example.com",
      event: "magic_link_requested",
    });

    // Ensure raw IP is never sent to PostHog (hashed anon_ prefix instead)
    expect(captured[1].distinct_id).toMatch(/^anon_[0-9a-f]{16}$/);
    expect(JSON.stringify(captured[1])).not.toContain(testIp);
    expect(captured[1].properties).toMatchObject({ os: "unix" });

    expect(captured[2]).toMatchObject({
      distinct_id: "anonymous",
      event: "install_script_downloaded",
      properties: { os: "windows" },
    });

    expect(captured[3]).toMatchObject({
      distinct_id: "alice@example.com",
      event: "api_token_created",
      properties: { scope: "agent" },
    });

    expect(captured[4]).toMatchObject({
      distinct_id: "alice@example.com",
      event: "project_limit_reached",
      properties: { trigger: "create_project" },
    });
    expect(captured[5]).toMatchObject({
      distinct_id: "alice@example.com",
      event: "project_limit_reached",
      properties: { trigger: "invite_collaborator" },
    });
    expect(captured[6]).toMatchObject({
      distinct_id: "alice@example.com",
      event: "project_limit_reached",
      properties: { trigger: "resume_project" },
    });

    expect(captured[7]).toMatchObject({
      distinct_id: "alice@example.com",
      event: "checkout_started",
      properties: { plan: "pro" },
    });
  });

  it("client trackEvent safely no-ops when PostHog is not initialized", () => {
    expect(() => trackEvent("explainer_video_played")).not.toThrow();
    expect(() => trackEvent("connect_modal_opened")).not.toThrow();
    expect(() => trackEvent("billing_modal_opened")).not.toThrow();
  });
});
