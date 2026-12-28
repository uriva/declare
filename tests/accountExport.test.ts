import { describe, expect, it } from "vitest";
import worker from "../worker/index";
import type { Env } from "../worker/types";
import {
  buildAccountExportFilename,
  exportAccountData,
  sanitizeExportMetadata,
  type AccountDataExport,
} from "../worker/lib/accountExport";
import { isAllowedForHumanToken } from "../worker/lib/controlPlane";
import { sha256Hex } from "../worker/lib/crypto";

const CANARIES = {
  githubWebhookSecret: "CANARY_GITHUB_WEBHOOK_SECRET_999",
  vaultCiphertext: "pq1:CANARY_ENCRYPTED_VAULT_SECRET_VALUE",
  vaultOAuthCiphertext: "pq1:CANARY_ENCRYPTED_OAUTH_REFRESH_TOKEN",
  vaultHint: "sk_l…CANARY_HINT",
  vaultOAuthClientId: "CANARY_OAUTH_CLIENT_ID_777",
  webhookTokenHash: "CANARY_WEBHOOK_TOKEN_HASH_123",
  webhookTokenPrefix: "whk_CANARYPREF",
  rawWebhookToken: "whk_CANARYRAWTOKEN123456",
  movieShareToken: "CANARY_MOVIE_SHARE_TOKEN_ABC",
  movieOgImage: "data:image/png;base64,CANARY_OG_IMAGE_BLOB",
  apiTokenRaw: "dcl_CANARY_API_TOKEN_RAW_999",
  apiTokenHash: "CANARY_API_TOKEN_HASH_999",
  apiTokenPrefix: "dcl_CANARYPR",
  sessionTokenRaw: "CANARY_SESSION_TOKEN_RAW_888",
  stripeCustomerId: "cus_CANARY_STRIPE_CUSTOMER",
  stripeSubscriptionId: "sub_CANARY_STRIPE_SUB",
  otherUserProjectName: "OTHER_USER_SECRET_PROJECT",
  otherUserSharedFile: "OTHER_USER_SHARED_FILE",
};

const createExportMockD1 = async (opts?: {
  sessionToken?: string;
  humanToken?: string;
  projectScopedToken?: string;
}) => {
  const sessionHash = opts?.sessionToken
    ? await sha256Hex(opts.sessionToken)
    : null;
  const humanTokenHash = opts?.humanToken
    ? await sha256Hex(opts.humanToken)
    : null;
  const scopedTokenHash = opts?.projectScopedToken
    ? await sha256Hex(opts.projectScopedToken)
    : null;

  const projects = [
    {
      id: "prj_1",
      slug: "acme-app",
      name: "Acme App",
      owner_email: "alice@example.com",
      status: "active",
      repo_slug: "alice/acme-app",
      github_webhook_secret: CANARIES.githubWebhookSecret,
      claire_bot_id: null,
      claire_chat_link: null,
      claire_conversations_link: null,
      claire_view_chat_group_id: null,
      max_open_issues: 30,
      max_human_issues: 3,
      spin_limit: 5,
      frozen_reason: null,
      created_at: 1_700_000_000_000,
      updated_at: 1_700_000_500_000,
      viewer_role: "admin",
      latest_version: 2,
      open_issues_count: 1,
      human_issues_count: 1,
      unread_issues_count: 0,
    },
    {
      id: "prj_other",
      slug: "bob-private",
      name: CANARIES.otherUserProjectName,
      owner_email: "bob@example.com",
      status: "active",
      repo_slug: null,
      github_webhook_secret: "bob-secret",
      claire_bot_id: null,
      claire_chat_link: null,
      claire_conversations_link: null,
      claire_view_chat_group_id: null,
      max_open_issues: 30,
      max_human_issues: 3,
      spin_limit: 5,
      frozen_reason: null,
      created_at: 1_700_000_000_000,
      updated_at: 1_700_000_500_000,
      viewer_role: "admin",
      latest_version: 1,
      open_issues_count: 0,
      human_issues_count: 0,
      unread_issues_count: 0,
    },
  ];

  const db = {
    prepare(sql: string) {
      const normalizedSql = sql.replace(/\s+/g, " ").trim();
      const exec = (args: unknown[]) => ({
        async first() {
          if (normalizedSql.includes("FROM auth_sessions WHERE token_hash = ?")) {
            if (sessionHash && String(args[0]) === sessionHash) {
              return {
                token_hash: sessionHash,
                email: "alice@example.com",
                expires_at: Date.now() + 3600_000,
              };
            }
            return null;
          }

          if (
            normalizedSql.includes("FROM api_tokens") &&
            normalizedSql.includes("WHERE token_hash = ?")
          ) {
            const hash = String(args[0]);
            if (humanTokenHash && hash === humanTokenHash) {
              return {
                id: "tok_human",
                user_email: "alice@example.com",
                project_id: null,
                name: "Alice CLI",
                scope: "human",
                token_hash: hash,
                token_prefix: CANARIES.apiTokenPrefix,
                last_used_at: null,
                created_at: 1_700_000_000_000,
                revoked_at: null,
              };
            }
            if (scopedTokenHash && hash === scopedTokenHash) {
              return {
                id: "tok_scoped",
                user_email: "alice@example.com",
                project_id: "prj_1",
                name: "Scoped agent",
                scope: "agent",
                token_hash: hash,
                token_prefix: CANARIES.apiTokenPrefix,
                last_used_at: null,
                created_at: 1_700_000_000_000,
                revoked_at: null,
              };
            }
            return null;
          }

          if (normalizedSql.includes("FROM users WHERE lower(email) = ?")) {
            if (String(args[0]) === "alice@example.com") {
              return {
                email: "alice@example.com",
                created_at: 1_700_000_000_000,
                last_login_at: 1_700_000_100_000,
                last_active_at: 1_700_000_200_000,
                plan: "pro",
                subscription_status: "active",
                current_period_start: 1_700_000_000_000,
                current_period_end: 1_702_592_000_000,
                stripe_customer_id: CANARIES.stripeCustomerId,
                stripe_subscription_id: CANARIES.stripeSubscriptionId,
              };
            }
            return null;
          }

          return null;
        },
        async run() {
          return { success: true };
        },
        async all() {
          if (
            normalizedSql.includes("FROM projects p") &&
            normalizedSql.includes("LEFT JOIN project_members pm")
          ) {
            const viewer = String(args[0]).toLowerCase();
            return {
              results: projects.filter(
                (p) => p.owner_email.toLowerCase() === viewer,
              ),
            };
          }

          if (normalizedSql.includes("FROM shared_files WHERE LOWER(owner_email) = ?")) {
            const owner = String(args[0]).toLowerCase();
            if (owner === "alice@example.com") {
              return {
                results: [
                  {
                    id: "shf_1",
                    owner_email: "alice@example.com",
                    title: "Growth Rules",
                    slug: "growth-rules",
                    content: "# Growth Rules\nAlways verify data.",
                    version: 3,
                    created_at: 1_700_000_010_000,
                    updated_at: 1_700_000_020_000,
                  },
                ],
              };
            }
            return {
              results: [
                {
                  id: "shf_bob",
                  owner_email: "bob@example.com",
                  title: CANARIES.otherUserSharedFile,
                  slug: "bob-rules",
                  content: "Private bob rules",
                  version: 1,
                  created_at: 1_700_000_010_000,
                  updated_at: 1_700_000_020_000,
                },
              ],
            };
          }

          if (normalizedSql.includes("FROM shared_file_projects")) {
            if (normalizedSql.includes("INNER JOIN shared_file_projects")) {
              return {
                results:
                  String(args[0]) === "prj_1"
                    ? [
                        {
                          id: "shf_1",
                          owner_email: "alice@example.com",
                          title: "Growth Rules",
                          slug: "growth-rules",
                          content: "# Growth Rules\nAlways verify data.",
                          version: 3,
                          created_at: 1_700_000_010_000,
                          updated_at: 1_700_000_020_000,
                        },
                      ]
                    : [],
              };
            }
            return {
              results: [{ shared_file_id: "shf_1", project_id: "prj_1" }],
            };
          }

          if (normalizedSql.includes("FROM project_members WHERE project_id = ?")) {
            return {
              results: [
                {
                  project_id: "prj_1",
                  email: "alice@example.com",
                  role: "admin",
                  invited_by: "alice@example.com",
                  created_at: 1_700_000_000_000,
                },
              ],
            };
          }

          if (normalizedSql.includes("FROM doc_versions WHERE project_id = ?")) {
            return {
              results: [
                {
                  id: "doc_1",
                  project_id: "prj_1",
                  version: 1,
                  content: "# Acme App\nInitial spec",
                  commit_message: "Initial doc",
                  author: "alice@example.com",
                  reason: null,
                  issue_number: null,
                  created_at: 1_700_000_000_000,
                },
                {
                  id: "doc_2",
                  project_id: "prj_1",
                  version: 2,
                  content: "# Acme App\nUpdated spec",
                  commit_message: "Refine goal",
                  author: "claire",
                  reason: "Owner approved",
                  issue_number: 1,
                  created_at: 1_700_000_050_000,
                },
              ],
            };
          }

          if (normalizedSql.includes("FROM issues WHERE project_id = ?")) {
            return {
              results: [
                {
                  id: "iss_1",
                  project_id: "prj_1",
                  number: 1,
                  title: "Fix checkout button",
                  body: "Checkout link fails on mobile.",
                  kind: "rule_violation",
                  status: "open",
                  assignee_type: "human",
                  assignee_label: "alice@example.com",
                  worker_bot_id: null,
                  worker_conversations_link: null,
                  parent_issue_id: null,
                  doc_excerpt: null,
                  proposed_doc_edit: null,
                  closure_receipt: null,
                  tag_label: "checkout",
                  tag_color: "red",
                  actions_json: null,
                  vault_requests_json: null,
                  author_model: "claude",
                  author_turn_id: "turn_1",
                  last_checked_at: null,
                  next_wake_at: null,
                  created_at: 1_700_000_010_000,
                  updated_at: 1_700_000_020_000,
                  closed_at: null,
                },
              ],
            };
          }

          if (normalizedSql.includes("FROM issue_comments WHERE project_id = ?")) {
            return {
              results: [
                {
                  id: "cmt_1",
                  issue_id: "iss_1",
                  project_id: "prj_1",
                  author: "claire",
                  body: "Investigating now.",
                  receipt: null,
                  proposed_doc_edit: null,
                  actions_json: null,
                  vault_requests_json: null,
                  model: "claude",
                  turn_id: "turn_1",
                  created_at: 1_700_000_015_000,
                },
              ],
            };
          }

          if (normalizedSql.includes("FROM project_highlights WHERE project_id = ?")) {
            return {
              results: [
                {
                  id: "hl_1",
                  project_id: "prj_1",
                  kind: "highlight",
                  badge: "Milestone",
                  title: "First 10 paying customers",
                  body: "Crossed 10 paying customers this week.",
                  author: "claire",
                  issue_number: 1,
                  doc_version: 2,
                  link_url: null,
                  link_label: null,
                  media_url: "/api/projects/prj_1/media/med_1.png",
                  media_mime: "image/png",
                  media_alt: "Chart",
                  event_id: "evt_1",
                  event_ids_json: JSON.stringify(["evt_1"]),
                  metric_json: null,
                  created_at: 1_700_000_060_000,
                },
              ],
            };
          }

          if (normalizedSql.includes("FROM project_movie_cuts WHERE project_id = ?")) {
            return {
              results: [
                {
                  id: "cut_1",
                  subtitle: "Launch week",
                  beats_json: JSON.stringify([
                    {
                      id: "b1",
                      kind: "shipped",
                      timestamp: 1_700_000_060_000,
                      headline: "Launched v1",
                      tldr: "Shipped initial release.",
                    },
                  ]),
                  generated_at: 1_700_000_070_000,
                  source_version: 2,
                  source_event_count: 2,
                  is_shared: 1,
                  shared_at: 1_700_000_080_000,
                  // Even if a mock returned extra columns, export ignores them
                  share_token: CANARIES.movieShareToken,
                  og_image: CANARIES.movieOgImage,
                },
              ],
            };
          }

          if (normalizedSql.includes("FROM events WHERE project_id = ?")) {
            return {
              results: [
                {
                  id: "evt_1",
                  project_id: "prj_1",
                  timestamp: 1_700_000_050_000,
                  actor: "claire",
                  action: "doc.committed",
                  summary: "Committed doc@v2",
                  target_type: "doc",
                  target_id: "doc_2",
                  cause_event_id: null,
                  metadata_json: JSON.stringify({ version: 2 }),
                },
                {
                  id: "evt_2",
                  project_id: "prj_1",
                  timestamp: 1_700_000_080_000,
                  actor: "alice@example.com",
                  action: "movie.shared",
                  summary: `Shared link https://declare.app/m/${CANARIES.movieShareToken}`,
                  target_type: "project",
                  target_id: "prj_1",
                  cause_event_id: null,
                  metadata_json: JSON.stringify({
                    cutId: "cut_1",
                    shareUrl: `https://declare.app/m/${CANARIES.movieShareToken}`,
                    tokenPrefix: CANARIES.webhookTokenPrefix,
                  }),
                },
              ],
            };
          }

          if (normalizedSql.includes("FROM project_schedules WHERE project_id = ?")) {
            return {
              results: [
                {
                  id: "sch_1",
                  project_id: "prj_1",
                  name: "Daily health check",
                  prompt: "Check site uptime and conversion rate.",
                  interval_minutes: 1440,
                  next_run_at: 1_700_086_400_000,
                  last_run_at: 1_700_000_000_000,
                  enabled: 1,
                  created_by: "claire",
                  created_at: 1_700_000_000_000,
                  updated_at: 1_700_000_000_000,
                },
              ],
            };
          }

          if (normalizedSql.includes("FROM project_webhooks WHERE project_id = ?")) {
            return {
              results: [
                {
                  id: "whk_1",
                  name: "GitHub",
                  token_hash: CANARIES.webhookTokenHash,
                  token_prefix: CANARIES.webhookTokenPrefix,
                  filter_code: "main = (p) => ({ notify: true })",
                  secret_name: "GH_WEBHOOK_SECRET",
                  signature_header: "x-hub-signature-256",
                  created_by: "claire",
                  last_triggered_at: 1_700_000_040_000,
                  trigger_count: 5,
                  created_at: 1_700_000_000_000,
                  updated_at: 1_700_000_040_000,
                },
              ],
            };
          }

          if (normalizedSql.includes("FROM project_secrets WHERE project_id = ?")) {
            return {
              results: [
                {
                  name: "STRIPE_KEY",
                  encrypted_value: CANARIES.vaultCiphertext,
                  hint: CANARIES.vaultHint,
                  hosts_json: JSON.stringify(["api.stripe.com"]),
                  secret_kind: "static",
                  oauth_meta_json: null,
                  encrypted_oauth_json: null,
                  created_at: 1_700_000_000_000,
                  updated_at: 1_700_000_010_000,
                },
                {
                  name: "X_OAUTH",
                  encrypted_value: CANARIES.vaultCiphertext,
                  hint: CANARIES.vaultHint,
                  hosts_json: JSON.stringify(["api.x.com"]),
                  secret_kind: "oauth2",
                  oauth_meta_json: JSON.stringify({
                    provider: "x",
                    clientId: CANARIES.vaultOAuthClientId,
                    scopes: ["tweet.read", "offline.access"],
                  }),
                  encrypted_oauth_json: CANARIES.vaultOAuthCiphertext,
                  created_at: 1_700_000_000_000,
                  updated_at: 1_700_000_020_000,
                },
              ],
            };
          }

          if (normalizedSql.includes("FROM project_media WHERE project_id = ?")) {
            return {
              results: [
                {
                  id: "med_1",
                  filename: "chart.png",
                  mime_type: "image/png",
                  media_kind: "image",
                  size_bytes: 12345,
                  sha256: "abc123",
                  width: 800,
                  height: 600,
                  alt: "Chart",
                  created_by: "claire",
                  created_at: 1_700_000_055_000,
                },
              ],
            };
          }

          if (normalizedSql.includes("FROM project_usage WHERE project_id = ?")) {
            return {
              results: [
                {
                  id: "usg_1",
                  harness: "claude",
                  model: "claude-sonnet-4",
                  thread_id: "thr_1",
                  turn_id: "turn_1",
                  input_tokens: 1200,
                  cache_read_tokens: 5000,
                  cache_write_tokens: 300,
                  output_tokens: 450,
                  cost_usd: 0.02,
                  duration_ms: 4200,
                  subagent_count: 0,
                  created_at: 1_700_000_050_000,
                },
              ],
            };
          }

          if (normalizedSql.includes("FROM issue_reads")) {
            return {
              results: [{ issue_id: "iss_1", last_read_at: 1_700_000_030_000 }],
            };
          }

          if (normalizedSql.includes("FROM issue_snoozes")) {
            return {
              results: [
                {
                  issue_id: "iss_1",
                  snoozed_until: 1_700_100_000_000,
                  created_at: 1_700_000_035_000,
                },
              ],
            };
          }

          return { results: [] };
        },
      });
      return { bind: (...args: unknown[]) => exec(args) };
    },
  } as unknown as D1Database;

  return { db };
};

describe("account data export", () => {
  it("formats dated export filenames cleanly", () => {
    const ts = Date.UTC(2026, 11, 28, 1, 30, 0);
    expect(buildAccountExportFilename(ts)).toBe("declare-export-2026-12-28.json");
  });

  it("scrubs sensitive metadata keys and token-shaped values recursively", () => {
    const cleaned = sanitizeExportMetadata({
      cutId: "cut_1",
      version: 4,
      shareUrl: `https://declare.app/m/${CANARIES.movieShareToken}`,
      shareToken: CANARIES.movieShareToken,
      tokenPrefix: CANARIES.webhookTokenPrefix,
      hint: CANARIES.vaultHint,
      nested: {
        keep: "ok",
        apiKey: "secret",
        note: `leaked ${CANARIES.apiTokenRaw} and ${CANARIES.rawWebhookToken} and ${CANARIES.vaultCiphertext}`,
      },
    });

    expect(cleaned).toEqual({
      cutId: "cut_1",
      version: 4,
      nested: {
        keep: "ok",
        note: "leaked [redacted] and [redacted] and [redacted]",
      },
    });
  });

  it("exports all user data while strictly excluding tokens, secrets, and other users' data", async () => {
    const { db } = await createExportMockD1();
    const exported = await exportAccountData(
      db,
      "Alice@Example.com",
      Date.UTC(2026, 11, 28, 2, 0, 0),
    );

    expect(exported.formatVersion).toBe(1);
    expect(exported.exportedBy).toBe("alice@example.com");
    expect(exported.account.plan).toBe("pro");
    expect(exported.sharedFiles).toHaveLength(1);
    expect(exported.sharedFiles[0].slug).toBe("growth-rules");

    expect(exported.projects).toHaveLength(1);
    const prj = exported.projects[0];
    expect(prj.slug).toBe("acme-app");
    expect(prj.documents.map((d) => d.version)).toEqual([1, 2]);
    expect(prj.issues).toHaveLength(1);
    expect(prj.issues[0].comments).toHaveLength(1);
    expect(prj.highlights).toHaveLength(1);
    expect(prj.movieCuts).toHaveLength(1);
    expect(prj.movieCuts[0].isShared).toBe(true);
    expect(prj.events).toHaveLength(2);
    expect(prj.schedules).toHaveLength(1);
    expect(prj.webhooks).toHaveLength(1);
    expect(prj.webhooks[0].name).toBe("GitHub");
    expect(prj.vaultSecrets).toEqual([
      {
        name: "STRIPE_KEY",
        hosts: ["api.stripe.com"],
        kind: "static",
        oauth: null,
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_010_000,
      },
      {
        name: "X_OAUTH",
        hosts: ["api.x.com"],
        kind: "oauth2",
        oauth: {
          provider: "x",
          scopes: ["tweet.read", "offline.access"],
        },
        createdAt: 1_700_000_000_000,
        updatedAt: 1_700_000_020_000,
      },
    ]);
    expect(prj.media).toHaveLength(1);
    expect(prj.media[0].downloadUrl).toBe(
      "/api/projects/prj_1/media/med_1.png?download=1",
    );
    expect(prj.usage.turns).toHaveLength(1);
    expect(prj.userState.issueReads).toHaveLength(1);
    expect(prj.userState.issueSnoozes).toHaveLength(1);

    // Exhaustive canary audit: ZERO tokens, ciphertexts, hints, share tokens, or other users' data
    const serialized = JSON.stringify(exported);
    for (const [label, canary] of Object.entries(CANARIES)) {
      expect(serialized, `Export leaked canary: ${label}`).not.toContain(canary);
    }
    expect(prj.events[1].metadata).toEqual({ cutId: "cut_1" });
  });

  it("enforces auth, blocks project-scoped tokens, and streams downloadable JSON from GET /api/account/export", async () => {
    expect(isAllowedForHumanToken("GET", "/api/account/export")).toBe(true);

    const sessionToken = CANARIES.sessionTokenRaw;
    const humanToken = CANARIES.apiTokenRaw;
    const projectScopedToken = "dcl_SCOPED_PROJECT_TOKEN_123";
    const { db } = await createExportMockD1({
      sessionToken,
      humanToken,
      projectScopedToken,
    });
    const env = { DB: db } as unknown as Env;

    // 1. Unauthenticated -> 401
    const unauthRes = await worker.fetch(
      new Request("https://declare.example/api/account/export"),
      env,
    );
    expect(unauthRes.status).toBe(401);

    // 2. Project-scoped token -> 403
    const scopedRes = await worker.fetch(
      new Request("https://declare.example/api/account/export", {
        headers: { Authorization: `Bearer ${projectScopedToken}` },
      }),
      env,
    );
    expect(scopedRes.status).toBe(403);

    // 3. Browser session with ?download=1 -> 200 attachment JSON with no-store
    const sessionRes = await worker.fetch(
      new Request("https://declare.example/api/account/export?download=1", {
        headers: { Cookie: `declare_session=${sessionToken}` },
      }),
      env,
    );
    expect(sessionRes.status).toBe(200);
    expect(sessionRes.headers.get("cache-control")).toBe("no-store");
    expect(sessionRes.headers.get("content-type")).toContain("application/json");
    expect(sessionRes.headers.get("content-disposition")).toMatch(
      /^attachment; filename="declare-export-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    const bodyText = await sessionRes.text();
    const parsed = JSON.parse(bodyText) as AccountDataExport;
    expect(parsed.exportedBy).toBe("alice@example.com");
    expect(parsed.projects).toHaveLength(1);
    for (const [label, canary] of Object.entries(CANARIES)) {
      expect(bodyText, `HTTP export leaked canary: ${label}`).not.toContain(
        canary,
      );
    }

    // 4. Global human-scoped API token -> 200 inline JSON
    const humanRes = await worker.fetch(
      new Request("https://declare.example/api/account/export", {
        headers: { Authorization: `Bearer ${humanToken}` },
      }),
      env,
    );
    expect(humanRes.status).toBe(200);
    expect(humanRes.headers.get("content-disposition")).toBeNull();
    const humanParsed = (await humanRes.json()) as AccountDataExport;
    expect(humanParsed.projects[0].slug).toBe("acme-app");
  });
});
