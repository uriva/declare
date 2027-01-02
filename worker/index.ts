import { Hono } from "hono";
import { getCookie, setCookie, deleteCookie } from "hono/cookie";
import pkg from "../package.json";
import { getVaultKey, type Env } from "./types";
import type {
  AssigneeType,
  IssueKind,
  ProjectDetail,
  ProjectMemberRole,
  ScheduledWakeup,
} from "../src/types";
import {
  DEFAULT_ADMIN_EMAIL,
  isValidEmail,
  normalizeEmail,
  sanitizeNextPath,
} from "./lib/auth";
import {
  getPlanSpec,
  isPaidPlanId,
  isSubscriptionActiveStatus,
  isUnlimitedUserEmail,
  resolveEffectivePlanId,
  type PlanId,
} from "../src/lib/pricing";
import { sanitizeHighlightInput } from "../src/lib/highlightsFeed";
import {
  findShellMangledFields,
  formatShellMangledError,
} from "../src/lib/shellExpansionGuard";
import {
  createStripeBillingPortalSession,
  createStripeCheckoutSession,
  extractSubscriptionPeriodMs,
  fetchStripeSubscription,
  inferPlanFromStripeSubscription,
  isDeclareStripeMetadata,
  verifyStripeWebhookSignature,
  type StripeSubscriptionObject,
} from "./lib/stripe";
import {
  createMagicToken,
  generateLoginCode,
  hashLoginCode,
  isValidLoginCode,
  normalizeLoginCode,
  randomToken,
  sha256Hex,
  verifyMagicToken,
} from "./lib/crypto";
import {
  formatUnifiedDiff,
  hasConflictMarkers,
  mergeThreeWay,
} from "./lib/diff";
import {
  appendUserChatMessage,
  getUserChatState,
  listUserChatMessages,
  markUserChatRead,
  MAX_CHAT_MESSAGE_LENGTH,
  normalizeChatAgentHandle,
} from "./lib/chat";
import {
  buildAccountExportFilename,
  exportAccountData,
} from "./lib/accountExport";
import {
  registerControlPlaneRoutes,
  type AppContext,
  type WorkerVariables,
} from "./lib/agentApi";
import { registerMcpRoutes } from "./lib/mcpServer";
import {
  getProjectEntityActivity,
  listProjectAgentMembers,
  resolveIssueDirectWakeAgents,
} from "./lib/agentMembers";
import {
  captureServerEvent,
  DEFAULT_POSTHOG_HOST,
  getSafeExecutionCtx,
} from "./lib/analytics";
import {
  buildAgentLlmsTxt,
  buildCliInstallPowerShellScript,
  buildCliInstallScript,
  buildHumanLlmsTxt,
  buildIntegrationsLlmsTxt,
  buildLlmsTxt,
  clearProjectWatcher,
  getLatestWakeEventId,
  isAllowedForHumanToken,
  listActiveProjectLocks,
  listConnectedAgentWatchers,
  listConnectedAgentWatchersByProjectIds,
  listProjectAccessTokens,
  listProjectSchedules,
  listProjectWebhooks,
  resolveApiToken,
  shouldWakeClaireOnHumanComment,
  shouldWakeClaireOnHumanIssueOpen,
} from "./lib/controlPlane";
import {
  sendCollaboratorInviteEmail,
  sendMagicLinkEmail,
  sendNewSignupAlertEmail,
} from "./lib/email";
import { getOrCreateVapidKeys, notifyUserAssignedPush } from "./lib/webPush";
import { isBlockedPrivateHost } from "./lib/vaultProxy";
import {
  buildDirectWakePayload,
  deleteProject,
  MAX_DIRECT_WAKE_PROMPT_LENGTH,
  resolveBaseUrl,
  runCronTick,
  wakeProjectAgents,
} from "./lib/orchestrator";
import {
  listBoardMessages,
  listCrossProjectLiveActivity,
  listProjectAgents,
} from "./lib/swarm";
import {
  connectSharedFileToProject,
  createSharedFile,
  deleteSharedFile,
  disconnectSharedFileFromProject,
  getSharedFileById,
  listProjectSharedFiles,
  listSharedFilesByOwner,
  notifyProjectOfSharedFileChange,
  shouldWakeSharedFileFromBody,
  shouldWakeSharedFileFromQuery,
  updateAndNotifySharedFile,
} from "./lib/sharedFiles";
import {
  MAX_MEDIA_BYTES,
  normalizeDeclaredMime,
} from "../src/lib/media";
import {
  createMediaByteStream,
  deleteProjectMedia,
  getProjectMediaMeta,
  listProjectMedia,
  MediaValidationError,
  parseHttpByteRange,
  saveProjectMedia,
} from "./lib/media";
import {
  extractDocumentDiagramCodes,
  parseDiagramBlock,
} from "../src/lib/diagramSpec";
import {
  recordGraphFailureAndMaybeWake,
  recordGraphSuccess,
} from "./lib/graphHealth";
import { maybeWakeOnMetricAnomaly } from "./lib/metricHealth";
import {
  runProjectDocumentWidget,
  WidgetExecutionError,
} from "./lib/widgets";
import {
  collectProjectWidgetFacts,
  ModelExecutionError,
  runProjectDocumentModel,
} from "./lib/models";
import { parseModelDirectives } from "../src/lib/modelSpec";
import type { WidgetRangeInput } from "../src/lib/widgetSpec";
import {
  sanitizeReturnPath,
  buildOAuthAuthorizeUrl,
  consumeOAuthPendingState,
  createOAuthPendingState,
  exchangeOAuthCode,
  generatePkcePair,
  getExistingOAuthClientSecret,
  refreshStoredOAuthSecret,
  scrubOAuthText,
  upsertOAuthVaultSecret,
  validateOAuthHttpsUrl,
} from "./lib/oauth";
import {
  getOAuthProviderPreset,
  parseOAuthScopes,
} from "../src/lib/oauthProviders";
import { BLOG_POSTS, findBlogPostBySlug } from "../src/lib/blog";
import {
  acknowledgeIssueNotification,
  addIssueComment,
  appendEvent,
  closeIssueByHuman,
  reopenIssueByHuman,
  snoozeIssueForUser,
  unsnoozeIssueForUser,
  commitDocVersion,
  consumeMagicLinkQuota,
  countActiveOwnedProjects,
  createAuthLoginCode,
  createProject,
  createProjectHighlight,
  deleteAuthLoginCode,
  deleteProjectHighlight,
  deletePushSubscription,
  deleteVaultSecret,
  disableProjectMovieShare,
  enableProjectMovieShare,
  getUserBilling,
  getUserBillingByStripeCustomer,
  getUserBillingByStripeSubscription,
  upsertUserBillingFromStripe,
  finishAgentRun,
  finishAllRunningAgentRuns,
  getDocVersionByNumber,
  getDocVersions,
  getIssuesWithComments,
  getLatestDocVersion,
  getProjectById,
  getProjectMemberRole,
  getPublicMovieByShareToken,
  getPublicMovieMetaByShareToken,
  getPublicMovieOgImageByShareToken,
  inviteProjectMember,
  listAgentRuns,
  listAssignedIssues,
  listEvents,
  listHighlightReadMap,
  listProjectHighlights,
  listProjectMembers,
  listProjectMovieHighlights,
  listProjects,
  listUnifiedHighlightsFeed,
  listVaultSecrets,
  markAllIssuesRead,
  markHighlightsSeen,
  markHighlightsUnseen,
  markIssueRead,
  markIssueUnread,
  normalizeSecretHosts,
  openIssue,
  overrideIssueByHuman,
  recordUserLogin,
  recordUserPresence,
  removeProjectMember,
  renameProject,
  resolveIssueByRef,
  resolveProjectCoordinatorEmail,
  updateProjectMemberRole,
  updateVaultSecretHosts,
  upsertPushSubscription,
  upsertVaultSecret,
  verifyAndConsumeAuthLoginCode,
} from "./lib/store";

const SESSION_COOKIE = "declare_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAGIC_LINK_TTL_MS = 30 * 60 * 1000;
const INVITE_LINK_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const app = new Hono<{
  Bindings: Env;
  Variables: WorkerVariables;
}>();

const isLocalHostname = (rawHostname: string): boolean => {
  const host = rawHostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host === "::1" ||
    host === "0.0.0.0" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local")
  );
};

// Redirect plain-HTTP requests on non-local hosts to HTTPS (301), preserving path and query string
app.use("*", async (c, next) => {
  const url = new URL(c.req.url);
  if (url.protocol === "http:" && !isLocalHostname(url.hostname)) {
    url.protocol = "https:";
    return c.redirect(url.toString(), 301);
  }
  await next();
});

const runInBackground = (
  c: AppContext,
  task: Promise<unknown>,
) => {
  const safe = task.catch((err) => {
    console.error("[background]", err);
  });
  try {
    c.executionCtx.waitUntil(safe);
  } catch {
    // Outside Worker runtime (e.g. unit tests)
  }
};

// --- Auth helpers ---

const createSession = async (
  db: D1Database,
  label: string,
  email: string,
): Promise<string> => {
  const raw = randomToken(32);
  const hash = await sha256Hex(raw);
  const now = Date.now();
  await db
    .prepare(
      "INSERT INTO auth_sessions (token_hash, label, email, created_at, expires_at) VALUES (?, ?, ?, ?, ?)",
    )
    .bind(hash, label, email.trim().toLowerCase(), now, now + SESSION_TTL_MS)
    .run();
  return raw;
};

const getSessionEmail = async (
  db: D1Database,
  cookieValue: string | undefined,
): Promise<string | null> => {
  if (!cookieValue) return null;
  const hash = await sha256Hex(cookieValue);
  const row = await db
    .prepare(
      "SELECT token_hash, email, expires_at FROM auth_sessions WHERE token_hash = ? LIMIT 1",
    )
    .bind(hash)
    .first();
  if (!row) return null;
  if (Number(row.expires_at) <= Date.now()) return null;
  return row.email ? String(row.email) : null;
};

const setSessionCookie = (c: AppContext, rawToken: string) => {
  const isHttps = new URL(c.req.url).protocol === "https:";
  setCookie(c, SESSION_COOKIE, rawToken, {
    httpOnly: true,
    sameSite: "Lax",
    secure: isHttps,
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
};

const getProjectAccess = async (c: AppContext, projectId: string) => {
  const tokenProjectId = c.get("tokenProjectId");
  const project = await getProjectById(c.env.DB, projectId);
  if (!project) return null;
  if (tokenProjectId && tokenProjectId !== project.id) return null;
  const role = await getProjectMemberRole(c.env.DB, project, c.get("userEmail"));
  if (!role) return null;
  return { project, role };
};

const getOwnedProject = async (c: AppContext, projectId: string) => {
  const access = await getProjectAccess(c, projectId);
  return access?.project ?? null;
};

// --- Auth routes ---

const completeSignIn = async (
  c: AppContext,
  rawEmail: string,
  sessionLabel: string,
): Promise<string> => {
  const email = normalizeEmail(rawEmail);
  const { isNewUser } = await recordUserLogin(c.env.DB, email);
  const adminEmail = normalizeEmail(c.env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL);
  if (isNewUser && adminEmail && email !== adminEmail) {
    const baseUrl = resolveBaseUrl(c.env, new URL(c.req.url).origin);
    runInBackground(
      c,
      sendNewSignupAlertEmail(c.env, {
        adminEmail,
        userEmail: email,
        baseUrl,
      }),
    );
  }
  const session = await createSession(c.env.DB, sessionLabel, email);
  setSessionCookie(c, session);
  captureServerEvent(c.env, getSafeExecutionCtx(c), {
    distinctId: email,
    event: isNewUser ? "user_signed_up" : "user_signed_in",
  });
  return email;
};

app.get("/auth/magic", async (c) => {
  const token = c.req.query("token") ?? "";
  const verified = c.env.AUTH_SECRET
    ? await verifyMagicToken(c.env.AUTH_SECRET, token)
    : { valid: false, email: null };
  if (!verified.valid || !verified.email) {
    return c.redirect("/?auth_error=invalid_magic_link");
  }
  await completeSignIn(c, verified.email, "magic-link");
  return c.redirect(sanitizeNextPath(c.req.query("next")));
});

app.get("/oauth/callback", async (c) => {
  const state = (c.req.query("state") ?? "").trim();
  const code = (c.req.query("code") ?? "").trim();
  const oauthError = (c.req.query("error") ?? "").trim();
  const oauthErrorDesc = (c.req.query("error_description") ?? "").trim();

  const sessionEmail = await getSessionEmail(
    c.env.DB,
    getCookie(c, SESSION_COOKIE),
  );
  if (!sessionEmail) {
    return c.redirect(
      `/?oauth_error=${encodeURIComponent("Please sign in to Declare before completing OAuth.")}`,
    );
  }

  const pending = await consumeOAuthPendingState(
    c.env.DB,
    getVaultKey(c.env),
    state,
  );
  if (!pending) {
    return c.redirect(
      `/?oauth_error=${encodeURIComponent("OAuth session expired or invalid. Please retry from Declare.")}`,
    );
  }

  const redirectWith = (param: "oauth_connected" | "oauth_error", value: string) => {
    const sep = pending.returnPath.includes("?") ? "&" : "?";
    return c.redirect(`${pending.returnPath}${sep}${param}=${encodeURIComponent(value)}`);
  };

  if (normalizeEmail(sessionEmail) !== normalizeEmail(pending.actorEmail)) {
    return redirectWith(
      "oauth_error",
      "Signed-in user does not match the account that started OAuth.",
    );
  }

  if (oauthError) {
    const msg =
      oauthErrorDesc && oauthErrorDesc !== oauthError
        ? `${oauthError}: ${oauthErrorDesc}`
        : oauthError;
    return redirectWith("oauth_error", msg.slice(0, 240));
  }

  if (!code) {
    return redirectWith("oauth_error", "Missing OAuth authorization code.");
  }

  const project = await getProjectById(c.env.DB, pending.projectId);
  if (!project || project.status === "killed") {
    return redirectWith("oauth_error", "Project is unavailable.");
  }

  const baseUrl = resolveBaseUrl(c.env, new URL(c.req.url).origin);
  const redirectUri = `${baseUrl}/oauth/callback`;

  try {
    const tokenRes = await exchangeOAuthCode({
      tokenUrl: pending.tokenUrl,
      code,
      redirectUri,
      clientId: pending.clientId,
      clientSecret: pending.clientSecret,
      codeVerifier: pending.usePkce ? pending.codeVerifier : null,
      tokenAuthMethod: pending.tokenAuthMethod,
      provider: pending.provider,
    });

    const saved = await upsertOAuthVaultSecret(c.env.DB, getVaultKey(c.env), {
      projectId: project.id,
      actorEmail: sessionEmail,
      name: pending.secretName,
      provider: pending.provider,
      authorizeUrl: pending.authorizeUrl,
      tokenUrl: pending.tokenUrl,
      clientId: pending.clientId,
      clientSecret: pending.clientSecret,
      scopes: pending.scopes,
      hosts: pending.hosts,
      tokenAuthMethod: pending.tokenAuthMethod,
      usePkce: pending.usePkce,
      accessToken: tokenRes.accessToken,
      refreshToken: tokenRes.refreshToken,
      expiresIn: tokenRes.expiresIn,
    });

    await recordUserPresence(c.env.DB, sessionEmail);

    let wokeFromIssue = false;
    if (pending.issueId && project.status === "active") {
      const targetIssue = await resolveIssueByRef(
        c.env.DB,
        project.id,
        pending.issueId,
      );
      if (targetIssue && targetIssue.status === "open") {
        const hostText =
          saved.secret.hosts.length > 0
            ? ` (allowed hosts: ${saved.secret.hosts.join(", ")})`
            : "";
        const refreshNote = saved.secret.oauth?.hasRefreshToken
          ? " with automatic token refresh"
          : "";
        const commented = await addIssueComment(c.env.DB, {
          projectId: project.id,
          issueId: targetIssue.id,
          author: sessionEmail,
          body: `Connected OAuth Vault secret \`${saved.secret.name}\`${hostText}${refreshNote}.`,
          reassignTo: "bot",
        });
        wokeFromIssue = true;
        await wakeProjectAgents(c.env, project, {
          kind: "issue.human_replied",
          reason: `${sessionEmail} connected OAuth secret ${saved.secret.name} on #${commented.issue.number}`,
          actorEmail: sessionEmail,
          causeEventId: commented.event.id,
          eventMetadata: {
            issueId: commented.issue.id,
            issueNumber: commented.issue.number,
            commentId: commented.comment.id,
            secretName: saved.secret.name,
            hosts: saved.secret.hosts,
          },
          taskDescription: `${sessionEmail} connected OAuth Vault secret "${saved.secret.name}"${hostText}${refreshNote} on #${commented.issue.number} ("${commented.issue.title}"). Use \`dcl vault proxy\` with \`{{${saved.secret.name}}}\` to continue.`,
        });
      }
    }

    if (!wokeFromIssue && project.status === "active") {
      await wakeProjectAgents(c.env, project, {
        kind: "vault.updated",
        reason: `OAuth Vault secret "${saved.secret.name}" connected`,
        actorEmail: sessionEmail,
        causeEventId: saved.event.id,
        eventMetadata: {
          secretName: saved.secret.name,
          hosts: saved.secret.hosts,
          kind: "oauth2",
        },
        taskDescription: `OAuth Vault secret "${saved.secret.name}"${
          saved.secret.hosts.length > 0
            ? ` (hosts: ${saved.secret.hosts.join(", ")})`
            : ""
        } was connected. Use \`{{${saved.secret.name}}}\` via \`dcl vault proxy\`; expired tokens auto-refresh server-side.`,
      });
    }

    return redirectWith("oauth_connected", saved.secret.name);
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    const safeMsg = scrubOAuthText(rawMsg, [
      code,
      pending.clientSecret,
      pending.codeVerifier,
    ]).slice(0, 240);
    return redirectWith("oauth_error", safeMsg || "OAuth token exchange failed.");
  }
});

app.get("/api/auth/me", async (c) => {
  const analytics = c.env.POSTHOG_PROJECT_TOKEN
    ? {
        posthogToken: c.env.POSTHOG_PROJECT_TOKEN,
        posthogHost: c.env.POSTHOG_HOST || DEFAULT_POSTHOG_HOST,
      }
    : null;
  const authHeader = c.req.header("authorization") ?? "";
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const rawToken = bearerMatch?.[1]?.trim();
  if (rawToken) {
    const resolved = await resolveApiToken(c.env.DB, rawToken);
    if (!resolved) {
      return c.json({ error: "Invalid or revoked API token" }, 401);
    }
    return c.json({
      authenticated: true,
      email: normalizeEmail(resolved.userEmail),
      authType: "token",
      tokenScope: resolved.scope,
      tokenProjectId: resolved.projectId,
      tokenAgentHandle: resolved.agentHandle ?? null,
      analytics,
    });
  }
  const email = await getSessionEmail(c.env.DB, getCookie(c, SESSION_COOKIE));
  return c.json({ authenticated: Boolean(email), email, analytics });
});

app.post("/api/auth/request-link", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    email?: string;
    next?: string;
  };
  const email = normalizeEmail(body.email ?? "");
  if (!isValidEmail(email)) {
    return c.json({ error: "Enter a valid email address" }, 400);
  }
  if (!c.env.AUTH_SECRET || !c.env.FORWARD_EMAIL_API_KEY) {
    return c.json({ error: "Email sign-in is temporarily unavailable" }, 503);
  }

  const allowed = await consumeMagicLinkQuota(c.env.DB, email);
  if (!allowed) {
    return c.json(
      { error: "Too many sign-in emails sent recently. Please check your inbox or wait a few minutes." },
      429,
    );
  }

  const token = await createMagicToken(
    c.env.AUTH_SECRET,
    MAGIC_LINK_TTL_MS,
    email,
  );
  const code = generateLoginCode();
  const codeHash = await hashLoginCode(c.env.AUTH_SECRET, email, code);
  const codeId = await createAuthLoginCode(c.env.DB, {
    email,
    codeHash,
    ttlMs: MAGIC_LINK_TTL_MS,
  });
  const origin = resolveBaseUrl(c.env, new URL(c.req.url).origin);
  const nextPath = sanitizeNextPath(body.next);
  const params = new URLSearchParams({ token });
  if (nextPath !== "/") {
    params.set("next", nextPath);
  }
  const magicUrl = `${origin}/auth/magic?${params.toString()}`;

  const sent = await sendMagicLinkEmail(c.env, {
    to: email,
    magicUrl,
    code,
    ttlMinutes: Math.round(MAGIC_LINK_TTL_MS / 60000),
  });
  if (!sent.sent) {
    await deleteAuthLoginCode(c.env.DB, codeId).catch(() => {});
    console.error("[auth] failed sending magic link", sent);
    return c.json(
      { error: "Could not send sign-in email. Please try again." },
      502,
    );
  }

  captureServerEvent(c.env, getSafeExecutionCtx(c), {
    distinctId: email,
    event: "magic_link_requested",
  });

  return c.json({ ok: true, email });
});

app.post("/api/auth/verify-code", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    email?: string;
    code?: string;
    next?: string;
  };
  const email = normalizeEmail(body.email ?? "");
  if (!isValidEmail(email)) {
    return c.json({ error: "Enter a valid email address" }, 400);
  }
  const code = normalizeLoginCode(body.code ?? "");
  if (!isValidLoginCode(code)) {
    return c.json({ error: "Enter the 6-digit code from your email." }, 400);
  }
  if (!c.env.AUTH_SECRET) {
    return c.json({ error: "Email sign-in is temporarily unavailable" }, 503);
  }

  const codeHash = await hashLoginCode(c.env.AUTH_SECRET, email, code);
  const result = await verifyAndConsumeAuthLoginCode(c.env.DB, {
    email,
    codeHash,
  });
  if (!result.ok) {
    if (result.reason === "too_many_attempts") {
      return c.json(
        { error: "Too many incorrect codes. Request a new sign-in email." },
        429,
      );
    }
    return c.json({ error: "That code is invalid or expired." }, 401);
  }

  await completeSignIn(c, email, "login-code");
  return c.json({ ok: true, email, next: sanitizeNextPath(body.next) });
});

app.post("/api/auth/logout", async (c) => {
  const raw = getCookie(c, SESSION_COOKIE);
  if (raw) {
    const hash = await sha256Hex(raw);
    await c.env.DB.prepare("DELETE FROM auth_sessions WHERE token_hash = ?")
      .bind(hash)
      .run();
  }
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
  return c.json({ ok: true });
});

// Protect all /api/* routes except /api/auth/*, /api/public/*, /api/stripe/webhook, and /api/health, and prevent stale caching
app.use("/api/*", async (c, next) => {
  const path = new URL(c.req.url).pathname;
  if (
    path.startsWith("/api/auth/") ||
    path.startsWith("/api/public/") ||
    path === "/api/stripe/webhook" ||
    path === "/api/health"
  ) {
    await next();
    c.header("Cache-Control", "no-store");
    return;
  }

  // Support Bearer API tokens (`dcl_...`) for the declare CLI & agents, or browser session cookie
  const authHeader = c.req.header("authorization") ?? "";
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  const rawToken =
    bearerMatch?.[1]?.trim() ||
    (path.endsWith("/events/stream") ? c.req.query("token")?.trim() : undefined);

  if (rawToken) {
    const resolved = await resolveApiToken(c.env.DB, rawToken);
    if (!resolved) {
      c.header("Cache-Control", "no-store");
      return c.json({ error: "Invalid or revoked API token" }, 401);
    }
    c.set("userEmail", normalizeEmail(resolved.userEmail));
    c.set("authType", "token");
    c.set("tokenProjectId", resolved.projectId);
    c.set("tokenAgentHandle", resolved.agentHandle ?? null);
    c.set("tokenScope", resolved.scope);
    if (
      resolved.scope === "human" &&
      !isAllowedForHumanToken(c.req.method, path)
    ) {
      c.header("Cache-Control", "no-store");
      return c.json(
        {
          error:
            "This API token is human-scoped and cannot call agent or admin endpoints. Use human endpoints (/api/projects, /state, /doc, /issues, /issues/:ref/comments, /issues/:ref/close, /issues/:ref/override, /wake) — see /llms-human.txt.",
          code: "human_token_scope_restricted",
        },
        403,
      );
    }
    await next();
    if (!c.res.headers.has("Cache-Control")) {
      c.header("Cache-Control", "no-store");
    }
    return;
  }

  const email = await getSessionEmail(c.env.DB, getCookie(c, SESSION_COOKIE));
  if (!email) {
    c.header("Cache-Control", "no-store");
    return c.json({ error: "Unauthorized" }, 401);
  }
  c.set("userEmail", normalizeEmail(email));
  c.set("authType", "session");
  c.set("tokenProjectId", null);
  c.set("tokenAgentHandle", null);
  c.set("tokenScope", null);
  await next();
  if (!c.res.headers.has("Cache-Control")) {
    c.header("Cache-Control", "no-store");
  }
});

app.get("/api/health", (c) => c.json({ ok: true, service: "declare" }));

interface StripeSyncResult {
  synced: boolean;
  email: string | null;
  previousPlan: PlanId | null;
  plan: PlanId | null;
  upgradedToPro: boolean;
}

const syncStripeSubscriptionToUser = async (
  env: Env,
  sub: StripeSubscriptionObject,
  fallbackEmail?: string | null,
): Promise<StripeSyncResult> => {
  if (!isDeclareStripeMetadata(sub.metadata)) {
    return {
      synced: false,
      email: null,
      previousPlan: null,
      plan: null,
      upgradedToPro: false,
    };
  }
  const customerId =
    typeof sub.customer === "string" ? sub.customer : sub.customer?.id ?? null;
  let email =
    sub.metadata?.userEmail?.trim().toLowerCase() ||
    fallbackEmail?.trim().toLowerCase() ||
    null;
  if (!email && sub.id) {
    const existingBySub = await getUserBillingByStripeSubscription(env.DB, sub.id);
    if (existingBySub) email = existingBySub.email;
  }
  if (!email && customerId) {
    const existingByCust = await getUserBillingByStripeCustomer(env.DB, customerId);
    if (existingByCust) email = existingByCust.email;
  }
  if (!email) {
    return {
      synced: false,
      email: null,
      previousPlan: null,
      plan: null,
      upgradedToPro: false,
    };
  }

  const active = isSubscriptionActiveStatus(sub.status);
  const plan = active ? inferPlanFromStripeSubscription(sub) : "free";
  const { startMs, endMs } = extractSubscriptionPeriodMs(sub);
  const result = await upsertUserBillingFromStripe(env.DB, {
    email,
    plan,
    stripeCustomerId: customerId,
    stripeSubscriptionId: sub.id,
    subscriptionStatus: sub.status,
    currentPeriodStart: startMs,
    currentPeriodEnd: endMs,
    clearBudgetExhausted: active,
  });
  return {
    synced: true,
    email: result.email,
    previousPlan: result.previousPlan,
    plan: result.plan,
    upgradedToPro: result.upgradedToPro,
  };
};

app.post("/api/stripe/webhook", async (c) => {
  const webhookSecret = c.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    return c.json({ error: "Stripe webhook is not configured" }, 503);
  }
  const rawBody = await c.req.text();
  const valid = await verifyStripeWebhookSignature({
    rawBody,
    signatureHeader: c.req.header("stripe-signature"),
    webhookSecret,
  });
  if (!valid) {
    return c.json({ error: "Invalid Stripe signature" }, 400);
  }

  let event: {
    type?: string;
    data?: { object?: Record<string, unknown> };
  };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return c.json({ error: "Invalid JSON payload" }, 400);
  }

  const eventType = event.type ?? "";
  const obj = event.data?.object ?? {};
  let upgradedEmail: string | null = null;

  if (eventType === "checkout.session.completed") {
    if (!isDeclareStripeMetadata(obj.metadata)) {
      return c.json({ received: true, ignored: true });
    }
    const email =
      (typeof obj.client_reference_id === "string" && obj.client_reference_id) ||
      (typeof obj.customer_email === "string" && obj.customer_email) ||
      (typeof (obj.metadata as Record<string, unknown> | undefined)?.userEmail === "string" &&
        String((obj.metadata as Record<string, unknown>).userEmail)) ||
      null;
    const customerId = typeof obj.customer === "string" ? obj.customer : null;
    const subscriptionId =
      typeof obj.subscription === "string" ? obj.subscription : null;
    const metaPlan =
      typeof (obj.metadata as Record<string, unknown> | undefined)?.plan === "string"
        ? String((obj.metadata as Record<string, unknown>).plan)
        : null;

    const sub =
      subscriptionId && c.env.STRIPE_SECRET_KEY
        ? await fetchStripeSubscription(
            c.env.STRIPE_SECRET_KEY,
            subscriptionId,
          ).catch(() => null)
        : null;

    if (sub) {
      const result = await syncStripeSubscriptionToUser(c.env, sub, email);
      if (result.upgradedToPro && result.email) {
        upgradedEmail = result.email;
      }
    } else if (email && isPaidPlanId(metaPlan)) {
      const result = await upsertUserBillingFromStripe(c.env.DB, {
        email,
        plan: metaPlan,
        stripeCustomerId: customerId,
        stripeSubscriptionId: subscriptionId,
        subscriptionStatus: "active",
        currentPeriodStart: Date.now(),
        clearBudgetExhausted: true,
      });
      if (result.upgradedToPro) {
        upgradedEmail = result.email;
      }
    }
  } else if (
    eventType === "customer.subscription.created" ||
    eventType === "customer.subscription.updated" ||
    eventType === "customer.subscription.deleted"
  ) {
    const result = await syncStripeSubscriptionToUser(
      c.env,
      obj as unknown as StripeSubscriptionObject,
    );
    if (result.upgradedToPro && result.email) {
      upgradedEmail = result.email;
    }
  } else if (eventType === "invoice.paid") {
    const subDetailsMeta =
      (obj.subscription_details as { metadata?: unknown } | undefined)?.metadata ??
      (
        obj.parent as
          | { subscription_details?: { metadata?: unknown } }
          | undefined
      )?.subscription_details?.metadata;
    if (subDetailsMeta && !isDeclareStripeMetadata(subDetailsMeta)) {
      return c.json({ received: true, ignored: true });
    }
    const subscriptionId =
      typeof obj.subscription === "string"
        ? obj.subscription
        : typeof (
              obj.parent as
                | { subscription_details?: { subscription?: unknown } }
                | undefined
            )?.subscription_details?.subscription === "string"
          ? String(
              (
                obj.parent as {
                  subscription_details: { subscription: string };
                }
              ).subscription_details.subscription,
            )
          : null;
    const customerEmail =
      typeof obj.customer_email === "string" ? obj.customer_email : null;
    if (subscriptionId && c.env.STRIPE_SECRET_KEY) {
      const sub = await fetchStripeSubscription(
        c.env.STRIPE_SECRET_KEY,
        subscriptionId,
      ).catch(() => null);
      if (sub) {
        const result = await syncStripeSubscriptionToUser(
          c.env,
          sub,
          customerEmail,
        );
        if (result.upgradedToPro && result.email) {
          upgradedEmail = result.email;
        }
      }
    }
  }

  if (upgradedEmail) {
    captureServerEvent(c.env, getSafeExecutionCtx(c), {
      distinctId: normalizeEmail(upgradedEmail),
      event: "pro_upgraded",
      properties: { plan: "pro" },
    });
  }

  return c.json({ received: true });
});

app.get("/api/account/export", async (c) => {
  if (c.get("tokenProjectId")) {
    return c.json(
      {
        error:
          "Project-scoped tokens cannot export full account data. Sign in to the web app or use a global API token.",
      },
      403,
    );
  }
  const userEmail = c.get("userEmail");
  const now = Date.now();
  const payload = await exportAccountData(c.env.DB, userEmail, now);
  const body = JSON.stringify(payload, null, 2);
  const download = c.req.query("download") === "1";
  const headers: Record<string, string> = {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  };
  if (download) {
    headers["Content-Disposition"] =
      `attachment; filename="${buildAccountExportFilename(now)}"`;
  }
  return new Response(body, { status: 200, headers });
});

app.get("/api/billing/status", async (c) => {
  const userEmail = c.get("userEmail");
  const stripeConfigured = Boolean(c.env.STRIPE_SECRET_KEY?.trim());
  const adminEmail = c.env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL;
  const isUnlimited =
    !stripeConfigured ||
    isUnlimitedUserEmail(userEmail, adminEmail, c.env.UNLIMITED_EMAILS);
  const [billing, activeProjectsCount] = await Promise.all([
    getUserBilling(c.env.DB, userEmail),
    countActiveOwnedProjects(c.env.DB, userEmail),
  ]);

  const effectivePlan = resolveEffectivePlanId(billing);
  const planSpec = getPlanSpec(effectivePlan);

  return c.json({
    plan: isUnlimited ? "pro" : effectivePlan,
    planName: !stripeConfigured
      ? "Self-hosted"
      : isUnlimited
        ? "Unlimited"
        : planSpec.name,
    isUnlimited,
    maxActiveProjects: isUnlimited ? null : planSpec.maxActiveProjects,
    activeProjectsCount,
    allowCollaborators: isUnlimited ? true : planSpec.allowCollaborators,
    currentPeriodEnd: billing.currentPeriodEnd,
    subscriptionStatus: billing.subscriptionStatus,
    hasStripeCustomer: Boolean(billing.stripeCustomerId),
    stripeConfigured,
  });
});

app.post("/api/billing/checkout", async (c) => {
  if (c.get("authType") !== "session") {
    return c.json(
      { error: "Billing checkout can only be started from a browser session" },
      403,
    );
  }
  const secretKey = c.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) {
    return c.json(
      { error: "Billing checkout is not configured on this instance." },
      503,
    );
  }
  const userEmail = c.get("userEmail");
  const body = (await c.req.json().catch(() => ({}))) as { plan?: string };
  if (!isPaidPlanId(body.plan)) {
    return c.json({ error: "Choose the 'pro' plan." }, 400);
  }
  const billing = await getUserBilling(c.env.DB, userEmail);
  const baseUrl = resolveBaseUrl(c.env, new URL(c.req.url).origin);
  try {
    const session = await createStripeCheckoutSession({
      secretKey,
      plan: "pro",
      userEmail,
      stripeCustomerId: billing.stripeCustomerId,
      baseUrl,
    });
    captureServerEvent(c.env, getSafeExecutionCtx(c), {
      distinctId: userEmail,
      event: "checkout_started",
      properties: { plan: "pro" },
    });
    return c.json({ url: session.url });
  } catch (err) {
    return c.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not start Stripe checkout.",
      },
      502,
    );
  }
});

app.post("/api/billing/portal", async (c) => {
  if (c.get("authType") !== "session") {
    return c.json(
      { error: "Billing portal can only be opened from a browser session" },
      403,
    );
  }
  const secretKey = c.env.STRIPE_SECRET_KEY?.trim();
  if (!secretKey) {
    return c.json({ error: "Billing portal is not configured yet." }, 503);
  }
  const userEmail = c.get("userEmail");
  const billing = await getUserBilling(c.env.DB, userEmail);
  if (!billing.stripeCustomerId) {
    return c.json({ error: "No active subscription found." }, 400);
  }
  const baseUrl = resolveBaseUrl(c.env, new URL(c.req.url).origin);
  try {
    const portal = await createStripeBillingPortalSession({
      secretKey,
      stripeCustomerId: billing.stripeCustomerId,
      baseUrl,
    });
    return c.json({ url: portal.url });
  } catch (err) {
    return c.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not open billing portal.",
      },
      502,
    );
  }
});

app.get("/api/public/movies/:token", async (c) => {
  const token = c.req.param("token");
  const movie = await getPublicMovieByShareToken(c.env.DB, token);
  if (!movie) {
    return c.json({ error: "Movie not found" }, 404);
  }
  return c.json({ movie });
});

app.post("/api/auth/magic-link", async (c) => {
  const email = await getSessionEmail(c.env.DB, getCookie(c, SESSION_COOKIE));
  if (!email) return c.json({ error: "Unauthorized" }, 401);
  const token = await createMagicToken(
    c.env.AUTH_SECRET,
    7 * 24 * 60 * 60 * 1000,
    email,
  );
  const origin = resolveBaseUrl(c.env, new URL(c.req.url).origin);
  return c.json({ url: `${origin}/auth/magic?token=${token}` });
});

// --- Founder UI API ---

app.post("/api/presence", async (c) => {
  await recordUserPresence(c.env.DB, c.get("userEmail"));
  return c.json({ ok: true });
});

app.get("/api/push/public-key", async (c) => {
  const vapid = await getOrCreateVapidKeys(c.env);
  return c.json({ publicKey: vapid.publicKey });
});

app.post("/api/push/subscribe", async (c) => {
  if (c.get("authType") !== "session") {
    return c.json(
      { error: "Push subscriptions can only be managed from a browser session" },
      403,
    );
  }
  const userEmail = c.get("userEmail");
  const body = (await c.req.json().catch(() => ({}))) as {
    endpoint?: string;
    keys?: { p256dh?: string; auth?: string };
  };
  const endpoint = body.endpoint?.trim() ?? "";
  const p256dh = body.keys?.p256dh?.trim() ?? "";
  const auth = body.keys?.auth?.trim() ?? "";

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(endpoint);
  } catch {
    return c.json({ error: "Invalid push endpoint URL" }, 400);
  }
  if (
    parsedUrl.protocol !== "https:" ||
    parsedUrl.username ||
    parsedUrl.password ||
    isBlockedPrivateHost(parsedUrl.hostname)
  ) {
    return c.json({ error: "Push endpoint must be a public HTTPS URL" }, 400);
  }
  if (!p256dh || !auth || p256dh.length > 200 || auth.length > 100) {
    return c.json({ error: "Invalid push subscription keys" }, 400);
  }

  await upsertPushSubscription(c.env.DB, {
    userEmail,
    endpoint,
    p256dh,
    auth,
    userAgent: c.req.header("user-agent") ?? null,
  });
  return c.json({ ok: true });
});

app.delete("/api/push/subscribe", async (c) => {
  if (c.get("authType") !== "session") {
    return c.json(
      { error: "Push subscriptions can only be managed from a browser session" },
      403,
    );
  }
  const userEmail = c.get("userEmail");
  const body = (await c.req.json().catch(() => ({}))) as {
    endpoint?: string;
  };
  const endpoint = body.endpoint?.trim() ?? "";
  if (!endpoint) {
    return c.json({ error: "endpoint is required" }, 400);
  }
  await deletePushSubscription(c.env.DB, userEmail, endpoint);
  return c.json({ ok: true });
});

app.get("/api/highlights", async (c) => {
  const viewerEmail = c.get("userEmail");
  const tokenProjectId = c.get("tokenProjectId");
  const isAgent = c.get("tokenScope") === "agent";
  const rawLimit = Number(c.req.query("limit"));
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 60;
  const projectParam = c.req.query("project")?.trim() || null;

  let effectiveProjectId: string | null = tokenProjectId ?? null;
  if (projectParam) {
    const access = await getProjectAccess(c, projectParam);
    if (!access) return c.json({ error: "Project not found" }, 404);
    effectiveProjectId = access.project.id;
  }

  const feed = await listUnifiedHighlightsFeed(c.env.DB, viewerEmail, {
    limit,
    projectId: effectiveProjectId,
    isAgent,
  });
  return c.json(feed);
});

app.post("/api/highlights/seen", async (c) => {
  const viewerEmail = c.get("userEmail");
  const body = (await c.req.json().catch(() => ({}))) as {
    items?: Array<{ id?: unknown; projectId?: unknown }>;
    ids?: unknown[];
    id?: unknown;
    projectId?: unknown;
  };
  const normalized: Array<{ id: string; projectId?: string | null }> = [];
  if (Array.isArray(body.items)) {
    for (const entry of body.items) {
      if (entry && typeof entry.id === "string" && entry.id.trim()) {
        normalized.push({
          id: entry.id.trim(),
          projectId:
            typeof entry.projectId === "string" ? entry.projectId.trim() : "",
        });
      }
    }
  } else if (Array.isArray(body.ids)) {
    for (const rawId of body.ids) {
      if (typeof rawId === "string" && rawId.trim()) {
        normalized.push({ id: rawId.trim(), projectId: "" });
      }
    }
  } else if (typeof body.id === "string" && body.id.trim()) {
    normalized.push({
      id: body.id.trim(),
      projectId:
        typeof body.projectId === "string" ? body.projectId.trim() : "",
    });
  }
  const res = await markHighlightsSeen(c.env.DB, viewerEmail, normalized);
  return c.json({ ok: true, ...res });
});

app.post("/api/highlights/unseen", async (c) => {
  const viewerEmail = c.get("userEmail");
  const body = (await c.req.json().catch(() => ({}))) as {
    ids?: unknown[];
    id?: unknown;
  };
  const ids: string[] = [];
  if (Array.isArray(body.ids)) {
    for (const rawId of body.ids) {
      if (typeof rawId === "string" && rawId.trim()) {
        ids.push(rawId.trim());
      }
    }
  } else if (typeof body.id === "string" && body.id.trim()) {
    ids.push(body.id.trim());
  }
  const res = await markHighlightsUnseen(c.env.DB, viewerEmail, ids);
  return c.json({ ok: true, ...res });
});

// --- Shared Files (cross-project practices / docs) ---

app.get("/api/shared-files", async (c) => {
  const viewerEmail = c.get("userEmail");
  const tokenProjectId = c.get("tokenProjectId");
  if (tokenProjectId) {
    const access = await getProjectAccess(c, tokenProjectId);
    if (!access) return c.json({ sharedFiles: [] });
    const sharedFiles = await listProjectSharedFiles(
      c.env.DB,
      access.project.id,
    );
    return c.json({ sharedFiles });
  }
  const sharedFiles = await listSharedFilesByOwner(c.env.DB, viewerEmail);
  return c.json({ sharedFiles });
});

app.post("/api/shared-files", async (c) => {
  const actorEmail = c.get("userEmail");
  if (c.get("tokenProjectId")) {
    return c.json(
      { error: "Project-scoped tokens cannot create shared files" },
      403,
    );
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    title?: string;
    content?: string;
    projectIds?: string[];
    wake?: boolean;
    wakeClaire?: boolean;
  };
  if (!body.title?.trim()) {
    return c.json({ error: "Title is required" }, 400);
  }
  let created;
  try {
    created = await createSharedFile(c.env.DB, {
      ownerEmail: actorEmail,
      title: body.title,
      content: body.content ?? "",
    });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }

  const requestedIds = Array.isArray(body.projectIds)
    ? [...new Set(body.projectIds.map((p) => String(p).trim()).filter(Boolean))]
    : [];
  const connectedIds: string[] = [];
  const wokenProjectIds: string[] = [];

  for (const pid of requestedIds) {
    const access = await getProjectAccess(c, pid);
    if (!access) continue;
    const { connected } = await connectSharedFileToProject(c.env.DB, {
      sharedFileId: created.id,
      projectId: access.project.id,
      connectedBy: actorEmail,
    });
    if (connected) {
      connectedIds.push(access.project.id);
      const res = await notifyProjectOfSharedFileChange(c.env, access.project, {
        kind: "connected",
        file: { ...created, projectIds: connectedIds },
        actorEmail,
        wake: shouldWakeSharedFileFromBody(body),
      });
      if (res.woken) wokenProjectIds.push(access.project.id);
    }
  }

  return c.json(
    {
      sharedFile: { ...created, projectIds: connectedIds },
      wokenProjectIds,
    },
    201,
  );
});

app.get("/api/shared-files/:id", async (c) => {
  const viewerEmail = c.get("userEmail");
  const tokenProjectId = c.get("tokenProjectId");
  const file = await getSharedFileById(c.env.DB, c.req.param("id"));
  if (!file) return c.json({ error: "Shared file not found" }, 404);
  if (tokenProjectId) {
    if (
      !file.projectIds.includes(tokenProjectId) ||
      !(await getProjectAccess(c, tokenProjectId))
    ) {
      return c.json({ error: "Shared file not found" }, 404);
    }
    return c.json({ sharedFile: file });
  }
  if (normalizeEmail(file.ownerEmail) !== normalizeEmail(viewerEmail)) {
    // Allow read if viewer has access to at least one connected project
    let allowed = false;
    for (const pid of file.projectIds) {
      if (await getProjectAccess(c, pid)) {
        allowed = true;
        break;
      }
    }
    if (!allowed) return c.json({ error: "Shared file not found" }, 404);
  }
  return c.json({ sharedFile: file });
});

app.patch("/api/shared-files/:id", async (c) => {
  const actorEmail = c.get("userEmail");
  const tokenProjectId = c.get("tokenProjectId");
  const existing = await getSharedFileById(c.env.DB, c.req.param("id"));
  if (!existing) return c.json({ error: "Shared file not found" }, 404);
  if (tokenProjectId) {
    const access = await getProjectAccess(c, tokenProjectId);
    if (!access || !existing.projectIds.includes(tokenProjectId)) {
      return c.json({ error: "Shared file not found" }, 404);
    }
    if (access.project.status === "killed") {
      return c.json(
        { error: "Cannot edit shared files from a killed project" },
        400,
      );
    }
  } else if (normalizeEmail(existing.ownerEmail) !== normalizeEmail(actorEmail)) {
    return c.json({ error: "Only the owner can edit this shared file" }, 403);
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    title?: string;
    content?: string;
    wake?: boolean;
    wakeClaire?: boolean;
  };

  const actor =
    c.get("tokenAgentHandle") ||
    (c.get("tokenScope") === "agent" && tokenProjectId ? "claire" : actorEmail);

  let result;
  try {
    result = await updateAndNotifySharedFile(c.env, {
      id: existing.id,
      title: body.title,
      content: body.content,
      actor,
      wake: shouldWakeSharedFileFromBody(body),
      skipWakeProjectId: tokenProjectId,
    });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }

  return c.json({
    sharedFile: result.file,
    changed: result.changed,
    wokenProjectIds: result.wokenProjectIds,
  });
});

app.post("/api/shared-files/:id/wake", async (c) => {
  if (c.get("tokenProjectId")) {
    return c.json(
      { error: "Project-scoped tokens cannot wake shared file projects" },
      403,
    );
  }
  const actorEmail = c.get("userEmail");
  const existing = await getSharedFileById(c.env.DB, c.req.param("id"));
  if (!existing) return c.json({ error: "Shared file not found" }, 404);
  if (normalizeEmail(existing.ownerEmail) !== normalizeEmail(actorEmail)) {
    return c.json({ error: "Only the owner can wake projects for this shared file" }, 403);
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    previousContent?: string;
    previousTitle?: string;
    projectIds?: string[];
  };

  const targetProjectIds = Array.isArray(body.projectIds)
    ? existing.projectIds.filter((pid) => body.projectIds!.includes(pid))
    : existing.projectIds;

  const wokenProjectIds: string[] = [];
  for (const pid of targetProjectIds) {
    const project = await getProjectById(c.env.DB, pid);
    if (!project) continue;
    const res = await notifyProjectOfSharedFileChange(c.env, project, {
      kind: "updated",
      file: existing,
      previousContent:
        typeof body.previousContent === "string"
          ? body.previousContent
          : undefined,
      previousTitle:
        typeof body.previousTitle === "string" ? body.previousTitle : undefined,
      actorEmail,
      wake: true,
    });
    if (res.woken) wokenProjectIds.push(project.id);
  }

  return c.json({ sharedFile: existing, wokenProjectIds });
});

app.delete("/api/shared-files/:id", async (c) => {
  if (c.get("tokenProjectId")) {
    return c.json(
      { error: "Project-scoped tokens cannot delete shared files" },
      403,
    );
  }
  const actorEmail = c.get("userEmail");
  const existing = await getSharedFileById(c.env.DB, c.req.param("id"));
  if (!existing) return c.json({ error: "Shared file not found" }, 404);
  if (normalizeEmail(existing.ownerEmail) !== normalizeEmail(actorEmail)) {
    return c.json({ error: "Only the owner can delete this shared file" }, 403);
  }
  const shouldWake = shouldWakeSharedFileFromQuery(c.req.query("wake"));

  const wokenProjectIds: string[] = [];
  for (const pid of existing.projectIds) {
    const project = await getProjectById(c.env.DB, pid);
    if (!project) continue;
    const res = await notifyProjectOfSharedFileChange(c.env, project, {
      kind: "disconnected",
      file: existing,
      actorEmail,
      wake: shouldWake,
    });
    if (res.woken) wokenProjectIds.push(project.id);
  }

  await deleteSharedFile(c.env.DB, existing.id);
  return c.json({ ok: true, wokenProjectIds });
});

app.post("/api/shared-files/:id/projects/:projectId", async (c) => {
  if (c.get("tokenProjectId")) {
    return c.json(
      { error: "Project-scoped tokens cannot manage shared file connections" },
      403,
    );
  }
  const actorEmail = c.get("userEmail");
  const existing = await getSharedFileById(c.env.DB, c.req.param("id"));
  if (!existing) return c.json({ error: "Shared file not found" }, 404);
  if (normalizeEmail(existing.ownerEmail) !== normalizeEmail(actorEmail)) {
    return c.json(
      { error: "Only the owner can connect this shared file" },
      403,
    );
  }
  const access = await getProjectAccess(c, c.req.param("projectId"));
  if (!access) return c.json({ error: "Project not found" }, 404);

  const body = (await c.req.json().catch(() => ({}))) as {
    wake?: boolean;
    wakeClaire?: boolean;
  };

  const { connected } = await connectSharedFileToProject(c.env.DB, {
    sharedFileId: existing.id,
    projectId: access.project.id,
    connectedBy: actorEmail,
  });

  const updated = (await getSharedFileById(c.env.DB, existing.id)) ?? existing;
  let woken = false;
  if (connected) {
    const res = await notifyProjectOfSharedFileChange(c.env, access.project, {
      kind: "connected",
      file: updated,
      actorEmail,
      wake: shouldWakeSharedFileFromBody(body),
    });
    woken = res.woken;
  }

  return c.json({ sharedFile: updated, connected, woken });
});

app.delete("/api/shared-files/:id/projects/:projectId", async (c) => {
  if (c.get("tokenProjectId")) {
    return c.json(
      { error: "Project-scoped tokens cannot manage shared file connections" },
      403,
    );
  }
  const actorEmail = c.get("userEmail");
  const existing = await getSharedFileById(c.env.DB, c.req.param("id"));
  if (!existing) return c.json({ error: "Shared file not found" }, 404);
  if (normalizeEmail(existing.ownerEmail) !== normalizeEmail(actorEmail)) {
    return c.json(
      { error: "Only the owner can disconnect this shared file" },
      403,
    );
  }
  const access = await getProjectAccess(c, c.req.param("projectId"));
  if (!access) return c.json({ error: "Project not found" }, 404);

  const shouldWake = shouldWakeSharedFileFromQuery(c.req.query("wake"));

  const { disconnected } = await disconnectSharedFileFromProject(c.env.DB, {
    sharedFileId: existing.id,
    projectId: access.project.id,
  });

  const updated = (await getSharedFileById(c.env.DB, existing.id)) ?? existing;
  let woken = false;
  if (disconnected) {
    const res = await notifyProjectOfSharedFileChange(c.env, access.project, {
      kind: "disconnected",
      file: existing,
      actorEmail,
      wake: shouldWake,
    });
    woken = res.woken;
  }

  return c.json({ sharedFile: updated, disconnected, woken });
});

app.put("/api/shared-files/:id/projects", async (c) => {
  if (c.get("tokenProjectId")) {
    return c.json(
      { error: "Project-scoped tokens cannot manage shared file connections" },
      403,
    );
  }
  const actorEmail = c.get("userEmail");
  const existing = await getSharedFileById(c.env.DB, c.req.param("id"));
  if (!existing) return c.json({ error: "Shared file not found" }, 404);
  if (normalizeEmail(existing.ownerEmail) !== normalizeEmail(actorEmail)) {
    return c.json(
      { error: "Only the owner can manage project connections" },
      403,
    );
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    projectIds?: string[];
    wake?: boolean;
    wakeClaire?: boolean;
  };
  if (!Array.isArray(body.projectIds)) {
    return c.json({ error: "projectIds array is required" }, 400);
  }

  const desiredSet = new Set<string>();
  const resolvedProjects = new Map<
    string,
    Awaited<ReturnType<typeof getProjectById>>
  >();
  for (const rawPid of body.projectIds) {
    const pid = String(rawPid).trim();
    if (!pid) continue;
    const access = await getProjectAccess(c, pid);
    if (!access) continue;
    desiredSet.add(access.project.id);
    resolvedProjects.set(access.project.id, access.project);
  }

  const currentSet = new Set(existing.projectIds);
  const added: string[] = [];
  const removed: string[] = [];
  const wokenProjectIds: string[] = [];

  for (const pid of desiredSet) {
    if (!currentSet.has(pid)) {
      const { connected } = await connectSharedFileToProject(c.env.DB, {
        sharedFileId: existing.id,
        projectId: pid,
        connectedBy: actorEmail,
      });
      if (connected) added.push(pid);
    }
  }

  for (const pid of currentSet) {
    if (!desiredSet.has(pid)) {
      const { disconnected } = await disconnectSharedFileFromProject(c.env.DB, {
        sharedFileId: existing.id,
        projectId: pid,
      });
      if (disconnected) removed.push(pid);
    }
  }

  const updated = (await getSharedFileById(c.env.DB, existing.id)) ?? existing;

  for (const pid of added) {
    const project = resolvedProjects.get(pid) ?? (await getProjectById(c.env.DB, pid));
    if (!project) continue;
    const res = await notifyProjectOfSharedFileChange(c.env, project, {
      kind: "connected",
      file: updated,
      actorEmail,
      wake: shouldWakeSharedFileFromBody(body),
    });
    if (res.woken) wokenProjectIds.push(project.id);
  }

  for (const pid of removed) {
    const project = await getProjectById(c.env.DB, pid);
    if (!project) continue;
    const res = await notifyProjectOfSharedFileChange(c.env, project, {
      kind: "disconnected",
      file: existing,
      actorEmail,
      wake: shouldWakeSharedFileFromBody(body),
    });
    if (res.woken) wokenProjectIds.push(project.id);
  }

  return c.json({ sharedFile: updated, added, removed, wokenProjectIds });
});

app.get("/api/projects", async (c) => {
  const viewerEmail = c.get("userEmail");
  const tokenProjectId = c.get("tokenProjectId");
  const [allProjects, allAssignedIssues] = await Promise.all([
    listProjects(c.env.DB, viewerEmail),
    listAssignedIssues(c.env.DB, viewerEmail),
  ]);
  const rawProjects = tokenProjectId
    ? allProjects.filter((p) => p.id === tokenProjectId)
    : allProjects;
  const projectIds = rawProjects.map((p) => p.id);
  const watcherByProject = await listConnectedAgentWatchersByProjectIds(
    c.env.DB,
    projectIds,
  );
  const liveActivity = await listCrossProjectLiveActivity(
    c.env.DB,
    rawProjects,
    watcherByProject,
  );
  const projects = rawProjects.map((p) => {
    const activeWatcher = watcherByProject.get(p.id) ?? null;
    return {
      ...p,
      activeWatcher,
    };
  });
  const assignedIssues = tokenProjectId
    ? allAssignedIssues.filter((i) => i.projectId === tokenProjectId)
    : allAssignedIssues;
  return c.json({ projects, assignedIssues, liveActivity });
});

app.post("/api/projects", async (c) => {
  if (c.get("tokenProjectId")) {
    return c.json(
      { error: "Project-scoped tokens cannot create projects" },
      403,
    );
  }
  const actorEmail = c.get("userEmail");
  const body = (await c.req.json()) as {
    name?: string;
    initialContent?: string;
  };
  if (!body.name?.trim()) {
    return c.json({ error: "Project name is required" }, 400);
  }

  const stripeConfigured = Boolean(c.env.STRIPE_SECRET_KEY?.trim());
  const adminEmail = c.env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL;
  if (
    stripeConfigured &&
    !isUnlimitedUserEmail(actorEmail, adminEmail, c.env.UNLIMITED_EMAILS)
  ) {
    const [billing, activeCount] = await Promise.all([
      getUserBilling(c.env.DB, actorEmail),
      countActiveOwnedProjects(c.env.DB, actorEmail),
    ]);
    const effectivePlan = resolveEffectivePlanId(billing);
    const planSpec = getPlanSpec(effectivePlan);
    if (
      planSpec.maxActiveProjects !== null &&
      activeCount >= planSpec.maxActiveProjects
    ) {
      captureServerEvent(c.env, getSafeExecutionCtx(c), {
        distinctId: actorEmail,
        event: "project_limit_reached",
        properties: { trigger: "create_project" },
      });
      return c.json(
        {
          error:
            "Free plan includes 1 active project. Upgrade to Pro ($5/mo) for unlimited projects and team collaborators.",
          code: "project_limit_reached",
        },
        402,
      );
    }
  }
  const content =
    body.initialContent?.trim() || `# ${body.name.trim()}\n\n`;

  const created = await createProject(c.env.DB, {
    name: body.name,
    ownerEmail: actorEmail,
    initialContent: content,
  });

  captureServerEvent(c.env, getSafeExecutionCtx(c), {
    distinctId: actorEmail,
    event: "project_created",
    properties: { project_id: created.project.id },
  });

  if (body.initialContent?.trim()) {
    await wakeProjectAgents(c.env, created.project, {
      kind: "doc.created",
      reason: "Initial declaration (doc@v1)",
      actorEmail,
      causeEventId: created.event.id,
      eventMetadata: { version: 1 },
      taskDescription: `New project "${created.project.name}" declared (doc@v1). Review Goals, Constraints, and Strategy.`,
    });
  }

  return c.json({ project: created.project }, 201);
});

const formatIntervalLabel = (minutes: number): string | null => {
  if (minutes <= 0) return null;
  if (minutes % (24 * 60) === 0) {
    const days = minutes / (24 * 60);
    return days === 1 ? "daily" : `every ${days}d`;
  }
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return hours === 1 ? "hourly" : `every ${hours}h`;
  }
  return `every ${minutes}m`;
};

app.get("/api/projects/:id", async (c) => {
  const actorEmail = c.get("userEmail");
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  const { project, role: viewerRole } = access;

  const [
    versions,
    issues,
    members,
    secrets,
    runs,
    events,
    highlights,
    highlightReadMap,
    movieHighlights,
    locks,
    webhooks,
    schedules,
    connectedWatchers,
    latestWakeEventId,
    sharedFiles,
    agents,
    agentMembers,
    boardResult,
    chatState,
  ] = await Promise.all([
    getDocVersions(c.env.DB, project.id),
    getIssuesWithComments(c.env.DB, project.id, actorEmail),
    listProjectMembers(c.env.DB, project.id),
    listVaultSecrets(c.env.DB, project.id),
    listAgentRuns(c.env.DB, project.id, 25),
    listEvents(c.env.DB, project.id, 150),
    listProjectHighlights(c.env.DB, project.id, 100),
    listHighlightReadMap(c.env.DB, actorEmail),
    listProjectMovieHighlights(c.env.DB, project.id),
    listActiveProjectLocks(c.env.DB, project.id),
    listProjectWebhooks(c.env.DB, project.id),
    listProjectSchedules(c.env.DB, project.id),
    listConnectedAgentWatchers(c.env.DB, project.id),
    getLatestWakeEventId(c.env.DB, project.id),
    listProjectSharedFiles(c.env.DB, project.id),
    listProjectAgents(c.env.DB, project.id),
    listProjectAgentMembers(c.env.DB, project.id),
    listBoardMessages(c.env.DB, project.id, { limit: 50 }),
    getUserChatState(c.env.DB, project.id, actorEmail, 80),
  ]);

  const hydratedIssues = issues;

  const scheduledWakeups: ScheduledWakeup[] =
    project.status === "active"
      ? schedules
          .filter((s) => s.enabled)
          .map((s) => ({
            id: `schedule:${s.id}`,
            at: s.nextRunAt,
            source: "task" as const,
            label: s.name,
            issueNumber: null,
            recurrence: formatIntervalLabel(s.intervalMinutes),
          }))
      : [];

  const highlightReads: Record<string, number> = {};
  if (highlightReadMap.size > 0) {
    for (const h of highlights) {
      const key = `hl:${h.id}`;
      const seenAt = highlightReadMap.get(key);
      if (seenAt != null) highlightReads[key] = seenAt;
    }
    for (const beat of movieHighlights[0]?.beats ?? []) {
      const key = `beat:${project.id}:${beat.id}`;
      const seenAt = highlightReadMap.get(key);
      if (seenAt != null) highlightReads[key] = seenAt;
    }
  }

  const projectTokens = await listProjectAccessTokens(
    c.env.DB,
    project.id,
    members.map((m) => m.email),
  );
  const entityActivity = await getProjectEntityActivity(c.env.DB, project.id, {
    memberEmails: members.map((m) => m.email),
    agentMembers,
    tokens: projectTokens,
  });

  const detail: ProjectDetail = {
    project: {
      ...project,
      claireChatLink: null,
      claireConversationsLink: null,
    },
    viewerRole,
    members,
    projectTokens,
    entityActivity,
    versions,
    issues: hydratedIssues,
    secrets,
    runs,
    locks,
    webhooks,
    schedules,
    connectedWatchers,
    events,
    highlights,
    highlightReads,
    sharedFiles,
    movieHighlights,
    scheduledWakeups,
    latestWakeEventId,
    agents,
    agentMembers,
    boardMessages: boardResult.messages,
    latestBoardSeq: boardResult.latestSeq,
    chatMessages: chatState.messages,
    chatUnreadCount: chatState.unreadCount,
    chatLastReadAt: chatState.lastReadAt,
  };
  return c.json(detail);
});

// --- Per-User Private Chat with Project Agent (strictly scoped to signed-in userEmail + agentHandle) ---
app.get("/api/projects/:id/chat", async (c) => {
  const actorEmail = c.get("userEmail");
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  const agentHandle = normalizeChatAgentHandle(
    c.req.query("agent") ?? c.req.query("agentHandle") ?? "claire",
  );
  const rawLimit = c.req.query("limit");
  const limit =
    rawLimit != null && rawLimit !== "" && Number.isFinite(Number(rawLimit))
      ? Number(rawLimit)
      : 80;
  const chatState = await getUserChatState(
    c.env.DB,
    access.project.id,
    actorEmail,
    limit,
    agentHandle,
  );
  return c.json(chatState);
});

app.post("/api/projects/:id/chat", async (c) => {
  const actorEmail = c.get("userEmail");
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  const { project } = access;
  if (project.status !== "active") {
    return c.json(
      { error: `Project is ${project.status}; chat is currently inactive.` },
      400,
    );
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    body?: string;
    agentHandle?: string;
    agent?: string;
  };
  const agentHandle = normalizeChatAgentHandle(
    body.agentHandle ?? body.agent ?? "claire",
  );
  const text = typeof body.body === "string" ? body.body.trim() : "";
  if (!text) {
    return c.json({ error: "Message body is required" }, 400);
  }
  if (text.length > MAX_CHAT_MESSAGE_LENGTH) {
    return c.json(
      {
        error: `Message is too long (max ${MAX_CHAT_MESSAGE_LENGTH.toLocaleString()} characters).`,
      },
      400,
    );
  }

  const message = await appendUserChatMessage(c.env.DB, {
    projectId: project.id,
    userEmail: actorEmail,
    agentHandle,
    authorType: "human",
    authorName: actorEmail,
    body: text,
  });

  const recentMessages = await listUserChatMessages(
    c.env.DB,
    project.id,
    actorEmail,
    { limit: 8, agentHandle },
  );

  const wakeResult = await wakeProjectAgents(c.env, project, {
    kind: "chat.message",
    reason: `Private chat message from ${actorEmail} to ${agentHandle}`,
    actorEmail,
    targetAgent: agentHandle,
    skipLedgerEvent: true,
    liveStep: "Replying in chat",
    eventMetadata: {
      userEmail: actorEmail,
      agentHandle,
      messageId: message.id,
      body: text,
      recentMessages: recentMessages.map((m) => ({
        authorType: m.authorType,
        authorName: m.authorName,
        body: m.body.slice(0, 800),
        createdAt: m.createdAt,
      })),
    },
    taskDescription: `Private chat message from ${actorEmail} (not shared with other users in this project). Reply directly to ${actorEmail} via \`dcl chat reply --user ${actorEmail} --body-file - <<'EOF'\`. Keep Q&A and brainstorming in chat, but if ${actorEmail} asks for or approves real project work (building/fixing something, opening a PR, running a campaign/experiment, or anything needing tracking/review), open a tracked Issue describing the work cleanly without quoting private chat remarks, track/hand off review there, and link the issue in your chat reply. Never share or quote this private chat with other project members or in the shared Log. Message:\n\n${text}`,
  });

  return c.json(
    {
      message,
      woken: wakeResult.woken,
      run: wakeResult.run ?? null,
    },
    201,
  );
});

app.post("/api/projects/:id/chat/read", async (c) => {
  const actorEmail = c.get("userEmail");
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  const body = (await c.req.json().catch(() => ({}))) as {
    agentHandle?: string;
    agent?: string;
  };
  const agentHandle = normalizeChatAgentHandle(
    body.agentHandle ??
      body.agent ??
      c.req.query("agent") ??
      c.req.query("agentHandle") ??
      "claire",
  );
  const lastReadAt = await markUserChatRead(
    c.env.DB,
    access.project.id,
    actorEmail,
    Date.now(),
    agentHandle,
  );
  return c.json({ ok: true, lastReadAt, agentHandle });
});

app.get("/api/projects/:id/shared-files", async (c) => {
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  const sharedFiles = await listProjectSharedFiles(c.env.DB, access.project.id);
  return c.json({ sharedFiles });
});

app.get("/api/projects/:id/highlights", async (c) => {
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  const rawLimit = Number(c.req.query("limit"));
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 100;
  if (c.req.query("feed") === "true") {
    const feed = await listUnifiedHighlightsFeed(c.env.DB, c.get("userEmail"), {
      limit,
      projectId: access.project.id,
      isAgent: c.get("tokenScope") === "agent",
    });
    return c.json(feed);
  }
  const highlights = await listProjectHighlights(
    c.env.DB,
    access.project.id,
    limit,
  );
  return c.json({ highlights });
});

app.post("/api/projects/:id/highlights", async (c) => {
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  if (access.project.status === "killed") {
    return c.json({ error: "Cannot post highlights on a killed project" }, 400);
  }
  const raw = (await c.req.json().catch(() => null)) as Record<
    string,
    unknown
  > | null;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return c.json({ error: "JSON object body is required" }, 400);
  }
  const parsed = sanitizeHighlightInput(raw);
  if (!parsed.ok) {
    return c.json({ error: parsed.error }, 400);
  }
  if (
    c.get("tokenScope") === "agent" &&
    raw.allowSuspiciousFormatting !== true &&
    String(raw.allowSuspiciousFormatting ?? "").toLowerCase() !== "true"
  ) {
    const matches = findShellMangledFields({
      title: parsed.value.title,
      tldr: parsed.value.tldr,
    });
    if (matches.length > 0) {
      return c.json(
        {
          ok: false,
          code: "shell_mangled_text",
          error: formatShellMangledError(matches, {
            commandHint: "dcl highlight --body-file - <<'EOF'",
          }),
          matches: matches.slice(0, 5),
        },
        400,
      );
    }
  }
  const author =
    c.get("tokenScope") === "agent"
      ? c.get("tokenAgentHandle") || "claire"
      : c.get("userEmail");
  const { highlight } = await createProjectHighlight(c.env.DB, {
    projectId: access.project.id,
    author,
    ...parsed.value,
  });
  return c.json({ highlight }, 201);
});

app.delete("/api/projects/:id/highlights/:highlightId", async (c) => {
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  const res = await deleteProjectHighlight(c.env.DB, {
    projectId: access.project.id,
    highlightId: c.req.param("highlightId"),
    actorEmail: c.get("userEmail"),
    isAdmin: access.role === "admin",
    isAgent: c.get("tokenScope") === "agent",
  });
  if (!res.deleted) {
    return c.json(
      {
        error: res.notFound
          ? "Highlight not found"
          : "You can only delete your own highlights",
      },
      res.notFound ? 404 : 403,
    );
  }
  return c.json({ ok: true });
});

app.get("/api/projects/:id/media", async (c) => {
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  const rawLimit = Number(c.req.query("limit"));
  const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? rawLimit : 50;
  const media = await listProjectMedia(c.env.DB, access.project.id, limit);
  return c.json({ media });
});

app.post("/api/projects/:id/media", async (c) => {
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  if (access.project.status === "killed") {
    return c.json({ error: "Cannot upload media to a killed project" }, 400);
  }

  const contentLengthRaw = c.req.header("content-length");
  if (contentLengthRaw) {
    const contentLength = Number(contentLengthRaw);
    if (
      Number.isFinite(contentLength) &&
      contentLength > MAX_MEDIA_BYTES + 262_144
    ) {
      return c.json(
        {
          error: `Media file exceeds maximum size of ${Math.round(MAX_MEDIA_BYTES / (1024 * 1024))} MB.`,
        },
        413,
      );
    }
  }

  const contentType = (c.req.header("content-type") ?? "").toLowerCase();
  let bytes: Uint8Array;
  let filename: string | null = null;
  let declaredMime: string | null = null;
  let alt: string | null = null;

  if (contentType.includes("multipart/form-data")) {
    let form: FormData;
    try {
      form = await c.req.formData();
    } catch {
      return c.json({ error: "Invalid multipart form-data body" }, 400);
    }
    const fileEntry = form.get("file");
    if (!fileEntry || typeof fileEntry === "string") {
      return c.json({ error: "Missing multipart 'file' field" }, 400);
    }
    const uploadedFile = fileEntry as File;
    if (uploadedFile.size > MAX_MEDIA_BYTES) {
      return c.json(
        {
          error: `Media file exceeds maximum size of ${Math.round(MAX_MEDIA_BYTES / (1024 * 1024))} MB.`,
        },
        413,
      );
    }
    bytes = new Uint8Array(await uploadedFile.arrayBuffer());
    const explicitName = form.get("filename");
    filename =
      typeof explicitName === "string" && explicitName.trim()
        ? explicitName.trim()
        : uploadedFile.name || null;
    declaredMime = normalizeDeclaredMime(uploadedFile.type);
    const altEntry = form.get("alt");
    alt = typeof altEntry === "string" ? altEntry : null;
  } else {
    const norm = normalizeDeclaredMime(contentType);
    const isBinaryBody =
      norm === "application/octet-stream" ||
      Boolean(
        norm &&
          (norm.startsWith("image/") ||
            norm.startsWith("video/") ||
            norm.startsWith("audio/")),
      );
    if (!isBinaryBody) {
      return c.json(
        {
          error:
            "Upload media with multipart/form-data ('file' field) or raw binary Content-Type (image/*, video/*, audio/*, application/octet-stream).",
        },
        400,
      );
    }
    const rawBuf = await c.req.arrayBuffer();
    bytes = new Uint8Array(rawBuf);
    filename = c.req.header("x-declare-filename") ?? null;
    declaredMime = norm === "application/octet-stream" ? null : norm;
    alt = c.req.header("x-declare-alt") ?? null;
  }

  const createdBy =
    c.get("tokenScope") === "agent" ? "claire" : c.get("userEmail");

  try {
    const media = await saveProjectMedia(c.env.DB, {
      projectId: access.project.id,
      bytes,
      filename,
      declaredMime,
      alt,
      createdBy,
    });
    return c.json({ ok: true, media }, 201);
  } catch (err) {
    if (err instanceof MediaValidationError) {
      return c.json({ error: err.message }, err.status);
    }
    throw err;
  }
});

app.on(["GET", "HEAD"], "/api/projects/:id/media/:mediaRef", async (c) => {
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  const media = await getProjectMediaMeta(
    c.env.DB,
    access.project.id,
    c.req.param("mediaRef"),
  );
  if (!media) return c.json({ error: "Media not found" }, 404);

  const etag = `"${media.sha256}"`;
  const download = c.req.query("download") === "1";
  const dispositionType = download ? "attachment" : "inline";
  const safeName = media.filename.replace(/["\\\r\n]/g, "_");

  const baseHeaders: Record<string, string> = {
    "Content-Type": media.mimeType,
    "Accept-Ranges": "bytes",
    ETag: etag,
    "Cache-Control": "private, max-age=31536000, immutable",
    Vary: "Cookie, Authorization",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
    "Content-Disposition": `${dispositionType}; filename="${safeName}"`,
  };

  const ifNoneMatch = c.req.header("if-none-match");
  if (ifNoneMatch && (ifNoneMatch.trim() === "*" || ifNoneMatch.includes(etag))) {
    return new Response(null, { status: 304, headers: baseHeaders });
  }

  const rangeHeader = c.req.header("range");
  if (rangeHeader) {
    const parsedRange = parseHttpByteRange(rangeHeader, media.sizeBytes);
    if (!parsedRange.ok) {
      return new Response(null, {
        status: 416,
        headers: {
          ...baseHeaders,
          "Content-Range": `bytes */${media.sizeBytes}`,
        },
      });
    }
    const length = parsedRange.end - parsedRange.start + 1;
    const body =
      c.req.method === "HEAD"
        ? null
        : createMediaByteStream(
            c.env.DB,
            media,
            parsedRange.start,
            parsedRange.end,
          );
    return new Response(body, {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Range": `bytes ${parsedRange.start}-${parsedRange.end}/${media.sizeBytes}`,
        "Content-Length": String(length),
      },
    });
  }

  const body =
    c.req.method === "HEAD"
      ? null
      : createMediaByteStream(c.env.DB, media, 0, media.sizeBytes - 1);
  return new Response(body, {
    status: 200,
    headers: {
      ...baseHeaders,
      "Content-Length": String(media.sizeBytes),
    },
  });
});

app.delete("/api/projects/:id/media/:mediaRef", async (c) => {
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  const res = await deleteProjectMedia(c.env.DB, {
    projectId: access.project.id,
    mediaRef: c.req.param("mediaRef"),
    actorEmail: c.get("userEmail"),
    isAdmin: access.role === "admin",
    isAgent: c.get("tokenScope") === "agent",
  });
  if (!res.deleted) {
    return c.json(
      {
        error: res.notFound
          ? "Media not found"
          : "You can only delete media you uploaded",
      },
      res.notFound ? 404 : 403,
    );
  }
  return c.json({ ok: true });
});

app.post("/api/projects/:id/members", async (c) => {
  const actorEmail = c.get("userEmail");
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  if (access.role !== "admin") {
    return c.json({ error: "Only project admins can invite collaborators" }, 403);
  }
  const stripeConfigured = Boolean(c.env.STRIPE_SECRET_KEY?.trim());
  const adminEmail = c.env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL;
  if (
    stripeConfigured &&
    !isUnlimitedUserEmail(access.project.ownerEmail, adminEmail, c.env.UNLIMITED_EMAILS)
  ) {
    const ownerBilling = await getUserBilling(c.env.DB, access.project.ownerEmail);
    const ownerPlan = getPlanSpec(resolveEffectivePlanId(ownerBilling));
    if (!ownerPlan.allowCollaborators) {
      captureServerEvent(c.env, getSafeExecutionCtx(c), {
        distinctId: actorEmail,
        event: "project_limit_reached",
        properties: { trigger: "invite_collaborator" },
      });
      return c.json(
        {
          error: "Team collaborators require Pro ($5/mo).",
          code: "collaborator_limit_reached",
        },
        402,
      );
    }
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    email?: string;
    role?: ProjectMemberRole;
  };
  const email = normalizeEmail(body.email ?? "");
  if (!isValidEmail(email)) {
    return c.json({ error: "Enter a valid email address" }, 400);
  }
  const role: ProjectMemberRole = body.role === "admin" ? "admin" : "member";

  const { member, event: inviteEvent } = await inviteProjectMember(c.env.DB, {
    projectId: access.project.id,
    email,
    role,
    invitedBy: actorEmail,
  });

  const baseUrl = resolveBaseUrl(c.env, new URL(c.req.url).origin);
  const nextPath = `/projects/${encodeURIComponent(access.project.slug)}`;
  const inviteUrl = c.env.AUTH_SECRET
    ? `${baseUrl}/auth/magic?token=${encodeURIComponent(
        await createMagicToken(c.env.AUTH_SECRET, INVITE_LINK_TTL_MS, email),
      )}&next=${encodeURIComponent(nextPath)}`
    : `${baseUrl}${nextPath}`;

  const emailRes = await sendCollaboratorInviteEmail(c.env, {
    to: email,
    invitedBy: actorEmail,
    projectName: access.project.name,
    role,
    inviteUrl,
    ttlDays: Math.round(INVITE_LINK_TTL_MS / (24 * 60 * 60 * 1000)),
  });

  if (!emailRes.sent) {
    console.error("[invite] failed sending invite email", {
      projectId: access.project.id,
      to: email,
      ...emailRes,
    });
  }

  await appendEvent(c.env.DB, {
    projectId: access.project.id,
    actor: "system",
    action: emailRes.sent ? "email.sent" : "email.failed",
    summary: emailRes.sent
      ? `Emailed invite to ${email}`
      : `Invite email to ${email} not sent (${emailRes.error ?? emailRes.skipped ?? "unknown"})`,
    targetType: "member",
    targetId: email,
    causeEventId: inviteEvent.id,
    metadata: {
      to: email,
      role,
      invitedBy: actorEmail,
      ...(emailRes.error ? { error: emailRes.error } : {}),
      ...(emailRes.skipped ? { skipped: emailRes.skipped } : {}),
    },
  }).catch(() => {});

  return c.json(
    {
      member,
      emailSent: emailRes.sent,
      ...(emailRes.sent
        ? {}
        : { emailError: emailRes.error ?? emailRes.skipped ?? "Email delivery failed" }),
    },
    201,
  );
});

app.patch("/api/projects/:id/members/:email", async (c) => {
  const actorEmail = c.get("userEmail");
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  if (access.role !== "admin") {
    return c.json({ error: "Only project admins can manage collaborators" }, 403);
  }
  const targetEmail = normalizeEmail(decodeURIComponent(c.req.param("email")));
  const body = (await c.req.json().catch(() => ({}))) as {
    role?: ProjectMemberRole;
  };
  if (body.role !== "admin" && body.role !== "member") {
    return c.json({ error: "Role must be 'admin' or 'member'" }, 400);
  }
  try {
    const res = await updateProjectMemberRole(c.env.DB, {
      projectId: access.project.id,
      email: targetEmail,
      role: body.role,
      actorEmail,
    });
    if (res.coordinatorReassignedTo) {
      await Promise.all([
        clearProjectWatcher(c.env.DB, access.project.id).catch(() => {}),
        finishAllRunningAgentRuns(
          c.env.DB,
          access.project.id,
          `Coordinator reassigned to ${res.coordinatorReassignedTo}`,
        ).catch(() => {}),
        c.env.DB
          .prepare("DELETE FROM agent_watchers WHERE project_id = ?")
          .bind(access.project.id)
          .run()
          .catch(() => {}),
      ]);
    }
    return c.json({
      member: res.member,
      ...(res.coordinatorReassignedTo
        ? { coordinatorEmail: res.coordinatorReassignedTo }
        : {}),
    });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

app.delete("/api/projects/:id/members/:email", async (c) => {
  const actorEmail = c.get("userEmail");
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  if (access.role !== "admin") {
    return c.json({ error: "Only project admins can remove collaborators" }, 403);
  }
  const targetEmail = normalizeEmail(decodeURIComponent(c.req.param("email")));
  try {
    const res = await removeProjectMember(c.env.DB, {
      projectId: access.project.id,
      email: targetEmail,
      actorEmail,
    });
    if (res.coordinatorReassignedTo) {
      await Promise.all([
        clearProjectWatcher(c.env.DB, access.project.id).catch(() => {}),
        finishAllRunningAgentRuns(
          c.env.DB,
          access.project.id,
          `Coordinator reassigned to ${res.coordinatorReassignedTo}`,
        ).catch(() => {}),
        c.env.DB
          .prepare("DELETE FROM agent_watchers WHERE project_id = ?")
          .bind(access.project.id)
          .run()
          .catch(() => {}),
      ]);
    }
    return c.json({
      ok: true,
      ...(res.coordinatorReassignedTo
        ? { coordinatorEmail: res.coordinatorReassignedTo }
        : {}),
    });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

app.post("/api/projects/:id/secrets", async (c) => {
  if (c.get("authType") !== "session") {
    return c.json(
      { error: "Vault secrets can only be managed from a browser session" },
      403,
    );
  }
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  if (project.status === "killed") {
    return c.json({ error: "Cannot modify secrets on a killed project" }, 400);
  }
  const body = (await c.req.json()) as {
    name?: string;
    value?: string;
    hosts?: string[];
    allowedAgents?: string[] | null;
    wake?: boolean;
  };
  try {
    const res = await upsertVaultSecret(c.env.DB, getVaultKey(c.env), {
      projectId: project.id,
      actorEmail,
      name: body.name ?? "",
      value: body.value ?? "",
      hosts: Array.isArray(body.hosts) ? body.hosts : [],
      ...(body.allowedAgents !== undefined
        ? { allowedAgents: body.allowedAgents }
        : {}),
    });

    await recordUserPresence(c.env.DB, c.get("userEmail"));

    if (body.wake !== false && project.status === "active") {
      await wakeProjectAgents(c.env, project, {
        kind: "vault.updated",
        reason: `Vault secret "${res.secret.name}" added`,
        actorEmail,
        causeEventId: res.event.id,
        eventMetadata: {
          secretName: res.secret.name,
          hosts: res.secret.hosts,
        },
        taskDescription: `Vault secret "${res.secret.name}"${
          res.secret.hosts.length > 0
            ? ` (hosts: ${res.secret.hosts.join(", ")})`
            : ""
        } was added for live Safescript widgets and hosted webhooks.`,
      });
    }

    return c.json(res, 201);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

app.post("/api/projects/:id/secrets/batch", async (c) => {
  if (c.get("authType") !== "session") {
    return c.json(
      { error: "Vault secrets can only be managed from a browser session" },
      403,
    );
  }
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  if (project.status === "killed") {
    return c.json({ error: "Cannot modify secrets on a killed project" }, 400);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    secrets?: Array<{ name?: string; value?: string; hosts?: string[] }>;
    hostUpdates?: Array<{
      secretId?: string;
      secretName?: string;
      addHosts?: string[];
      hosts?: string[];
    }>;
    issueId?: string;
    wake?: boolean;
  };

  const secretInputs = Array.isArray(body.secrets) ? body.secrets : [];
  const hostUpdateInputs = Array.isArray(body.hostUpdates) ? body.hostUpdates : [];
  if (secretInputs.length === 0 && hostUpdateInputs.length === 0) {
    return c.json(
      { error: "Provide at least one secret or host update" },
      400,
    );
  }

  const vaultKey = getVaultKey(c.env);
  try {
    const savedSecrets: Array<Awaited<ReturnType<typeof upsertVaultSecret>>["secret"]> = [];
    const updatedHostSecrets: Array<Awaited<ReturnType<typeof updateVaultSecretHosts>>["secret"]> = [];
    const summaryLines: string[] = [];
    let lastEventId: string | null = null;

    for (const item of secretInputs) {
      const hosts = Array.isArray(item.hosts) ? item.hosts : [];
      const res = await upsertVaultSecret(c.env.DB, vaultKey, {
        projectId: project.id,
        actorEmail,
        name: item.name ?? "",
        value: item.value ?? "",
        hosts,
      });
      savedSecrets.push(res.secret);
      lastEventId = res.event.id;
      summaryLines.push(
        `Saved \`${res.secret.name}\`${
          res.secret.hosts.length > 0
            ? ` (allowed hosts: ${res.secret.hosts.join(", ")})`
            : ""
        }`,
      );
    }

    if (hostUpdateInputs.length > 0) {
      const currentSecrets = await listVaultSecrets(c.env.DB, project.id);
      for (const update of hostUpdateInputs) {
        const match = update.secretId
          ? currentSecrets.find((s) => s.id === update.secretId)
          : update.secretName
            ? currentSecrets.find(
                (s) =>
                  s.name.toLowerCase() ===
                  String(update.secretName).trim().toLowerCase(),
              )
            : undefined;
        if (!match) {
          return c.json(
            {
              error: `Secret "${update.secretName ?? update.secretId ?? ""}" not found`,
            },
            404,
          );
        }

        const nextHosts = Array.isArray(update.addHosts)
          ? normalizeSecretHosts([...match.hosts, ...update.addHosts])
          : Array.isArray(update.hosts)
            ? normalizeSecretHosts(update.hosts)
            : null;
        if (!nextHosts) {
          return c.json(
            { error: `Allowed hosts list is required for "${match.name}"` },
            400,
          );
        }

        const updated = await updateVaultSecretHosts(c.env.DB, vaultKey, {
          projectId: project.id,
          secretId: match.id,
          actorEmail,
          hosts: nextHosts,
        });
        updatedHostSecrets.push(updated.secret);
        if (updated.changed && updated.event) {
          lastEventId = updated.event.id;
          summaryLines.push(
            `Updated allowed hosts on \`${updated.secret.name}\` (${updated.secret.hosts.join(", ")})`,
          );
        }
      }
    }

    await recordUserPresence(c.env.DB, actorEmail);

    let updatedIssue: Awaited<ReturnType<typeof addIssueComment>>["issue"] | undefined;
    let addedComment: Awaited<ReturnType<typeof addIssueComment>>["comment"] | undefined;

    if (body.issueId && summaryLines.length > 0) {
      const targetIssue = await resolveIssueByRef(
        c.env.DB,
        project.id,
        String(body.issueId),
      );
      if (targetIssue && targetIssue.status === "open") {
        const commented = await addIssueComment(c.env.DB, {
          projectId: project.id,
          issueId: targetIssue.id,
          author: actorEmail,
          body: summaryLines.join("\n"),
          reassignTo: "bot",
        });
        updatedIssue = commented.issue;
        addedComment = commented.comment;

        if (project.status === "active") {
          await wakeProjectAgents(c.env, project, {
            kind: "issue.human_replied",
            reason: `${actorEmail} updated Vault on #${commented.issue.number}`,
            actorEmail,
            causeEventId: commented.event.id,
            eventMetadata: {
              issueId: commented.issue.id,
              issueNumber: commented.issue.number,
              commentId: commented.comment.id,
              secretNames: [
                ...savedSecrets.map((s) => s.name),
                ...updatedHostSecrets.map((s) => s.name),
              ],
            },
            taskDescription: `${actorEmail} completed Vault updates on #${commented.issue.number} ("${commented.issue.title}"):\n${summaryLines.join("\n")}`,
          });
        }
      }
    }

    if (
      !addedComment &&
      body.wake !== false &&
      summaryLines.length > 0 &&
      project.status === "active"
    ) {
      const names = [
        ...savedSecrets.map((s) => s.name),
        ...updatedHostSecrets.map((s) => s.name),
      ];
      await wakeProjectAgents(c.env, project, {
        kind: "vault.updated",
        reason: `Vault updated (${names.join(", ")})`,
        actorEmail,
        causeEventId: lastEventId,
        eventMetadata: { secretNames: names },
        taskDescription: `Vault secrets updated:\n${summaryLines.join("\n")}`,
      });
    }

    return c.json({
      secrets: savedSecrets,
      updatedHostSecrets,
      ...(updatedIssue ? { issue: updatedIssue } : {}),
      ...(addedComment ? { comment: addedComment } : {}),
    });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

app.post("/api/projects/:id/oauth/start", async (c) => {
  if (c.get("authType") !== "session") {
    return c.json(
      { error: "OAuth login must be started from a browser session" },
      403,
    );
  }
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  if (project.status === "killed") {
    return c.json({ error: "Cannot connect OAuth on a killed project" }, 400);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    name?: string;
    provider?: string;
    authorizeUrl?: string;
    tokenUrl?: string;
    clientId?: string;
    clientSecret?: string;
    scopes?: string[] | string;
    hosts?: string[] | string;
    usePkce?: boolean;
    tokenAuthMethod?: "auto" | "basic" | "body" | "none";
    extraAuthParams?: Record<string, string>;
    issueId?: string;
    returnPath?: string;
  };

  try {
    const preset = getOAuthProviderPreset(body.provider);
    const secretName = (body.name ?? preset?.defaultSecretName ?? "").trim();
    if (!secretName) {
      return c.json({ error: "Secret name is required" }, 400);
    }

    const authorizeUrl = validateOAuthHttpsUrl(
      body.authorizeUrl ?? preset?.authorizeUrl ?? "",
      "Authorize URL",
    );
    const tokenUrl = validateOAuthHttpsUrl(
      body.tokenUrl ?? preset?.tokenUrl ?? "",
      "Token URL",
    );
    const clientId = (body.clientId ?? "").trim();
    if (!clientId) {
      return c.json({ error: "OAuth Client ID is required" }, 400);
    }

    const vaultKey = getVaultKey(c.env);
    let clientSecret = body.clientSecret?.trim() || null;
    if (!clientSecret) {
      clientSecret = await getExistingOAuthClientSecret(
        c.env.DB,
        vaultKey,
        project.id,
        secretName,
        tokenUrl,
      );
    }

    const scopes = parseOAuthScopes(
      body.scopes !== undefined ? body.scopes : preset?.defaultScopes ?? [],
    );
    const rawHosts =
      body.hosts !== undefined
        ? Array.isArray(body.hosts)
          ? body.hosts
          : String(body.hosts).split(/[,\s]+/)
        : preset?.defaultHosts ?? [];
    const hosts = normalizeSecretHosts(rawHosts);

    const usePkce =
      typeof body.usePkce === "boolean"
        ? body.usePkce
        : preset?.usePkce ?? true;
    const rawMethod = body.tokenAuthMethod ?? preset?.tokenAuthMethod ?? "auto";
    const tokenAuthMethod =
      rawMethod === "basic" || rawMethod === "body" || rawMethod === "none"
        ? rawMethod
        : "auto";

    let resolvedIssueId: string | null = null;
    if (body.issueId) {
      const targetIssue = await resolveIssueByRef(
        c.env.DB,
        project.id,
        String(body.issueId),
      );
      if (targetIssue) resolvedIssueId = targetIssue.id;
    }

    const pkce = usePkce
      ? await generatePkcePair()
      : { codeVerifier: "", codeChallenge: null as string | null };

    const fallbackReturn = resolvedIssueId
      ? `/projects/${project.slug}/issues`
      : `/projects/${project.slug}/vault`;
    const returnPath = sanitizeReturnPath(body.returnPath, fallbackReturn);

    const pending = await createOAuthPendingState(c.env.DB, vaultKey, {
      projectId: project.id,
      secretName,
      actorEmail,
      issueId: resolvedIssueId,
      provider: preset?.id ?? (body.provider?.trim().toLowerCase() || null),
      authorizeUrl,
      tokenUrl,
      clientId,
      clientSecret,
      scopes,
      hosts,
      codeVerifier: pkce.codeVerifier,
      usePkce,
      tokenAuthMethod,
      returnPath,
    });

    const baseUrl = resolveBaseUrl(c.env, new URL(c.req.url).origin);
    const redirectUri = `${baseUrl}/oauth/callback`;
    const extraAuthParams =
      body.extraAuthParams ?? preset?.extraAuthParams ?? undefined;

    const fullAuthorizeUrl = buildOAuthAuthorizeUrl({
      authorizeUrl,
      clientId,
      redirectUri,
      state: pending.state,
      scopes,
      codeChallenge: pkce.codeChallenge,
      extraAuthParams,
    });

    return c.json({
      authorizeUrl: fullAuthorizeUrl,
      redirectUri,
      state: pending.state,
    });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

app.post("/api/projects/:id/oauth/:secretId/refresh", async (c) => {
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  if (project.status === "killed") {
    return c.json({ error: "Cannot refresh tokens on a killed project" }, 400);
  }
  const result = await refreshStoredOAuthSecret(c.env.DB, getVaultKey(c.env), {
    projectId: project.id,
    secretId: c.req.param("secretId"),
  });
  if (!result.ok) {
    return c.json({ error: result.error }, result.status as 400 | 404 | 502);
  }
  await recordUserPresence(c.env.DB, c.get("userEmail"));
  return c.json({ ok: true, secret: result.secret });
});

app.patch("/api/projects/:id/secrets/:secretId", async (c) => {
  if (c.get("authType") !== "session") {
    return c.json(
      { error: "Vault secrets can only be managed from a browser session" },
      403,
    );
  }
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  if (project.status === "killed") {
    return c.json({ error: "Cannot modify secrets on a killed project" }, 400);
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    hosts?: unknown;
    allowedAgents?: unknown;
    wake?: boolean;
  };
  const hasHosts = body.hosts !== undefined;
  const hasAllowedAgents = body.allowedAgents !== undefined;
  if (!hasHosts && !hasAllowedAgents) {
    return c.json(
      { error: "Provide hosts and/or allowedAgents to update" },
      400,
    );
  }
  if (hasHosts && !Array.isArray(body.hosts)) {
    return c.json({ error: "Allowed hosts list must be an array" }, 400);
  }
  if (
    hasAllowedAgents &&
    body.allowedAgents !== null &&
    !Array.isArray(body.allowedAgents)
  ) {
    return c.json(
      { error: "allowedAgents must be an array of agent handles or null" },
      400,
    );
  }
  const hosts = hasHosts
    ? (body.hosts as unknown[]).filter((h): h is string => typeof h === "string")
    : undefined;
  const allowedAgents = hasAllowedAgents
    ? body.allowedAgents === null
      ? null
      : (body.allowedAgents as unknown[]).filter(
          (a): a is string => typeof a === "string",
        )
    : undefined;
  try {
    const res = await updateVaultSecretHosts(c.env.DB, getVaultKey(c.env), {
      projectId: project.id,
      secretId: c.req.param("secretId"),
      actorEmail,
      hosts,
      allowedAgents,
    });

    await recordUserPresence(c.env.DB, actorEmail);

    if (res.changed && body.wake !== false && project.status === "active" && res.event) {
      await wakeProjectAgents(c.env, project, {
        kind: "vault.updated",
        reason: `Vault secret "${res.secret.name}" settings updated`,
        actorEmail,
        causeEventId: res.event.id,
        eventMetadata: {
          secretName: res.secret.name,
          hosts: res.secret.hosts,
          allowedAgents: res.secret.allowedAgents ?? null,
        },
      });
    }

    return c.json({
      secret: res.secret,
      changed: res.changed,
      event: res.event,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, message === "Secret not found" ? 404 : 400);
  }
});

app.delete("/api/projects/:id/secrets/:secretId", async (c) => {
  if (c.get("authType") !== "session") {
    return c.json(
      { error: "Vault secrets can only be managed from a browser session" },
      403,
    );
  }
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  try {
    const deleted = await deleteVaultSecret(
      c.env.DB,
      project.id,
      c.req.param("secretId"),
      actorEmail,
    );
    return c.json({ ok: true, event: deleted.event });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

app.patch("/api/projects/:id", async (c) => {
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  if (access.role !== "admin") {
    return c.json({ error: "Only project admins can rename a project" }, 403);
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    name?: unknown;
  };
  if (typeof body.name !== "string") {
    return c.json({ error: "Project name is required" }, 400);
  }
  try {
    const res = await renameProject(c.env.DB, {
      project: access.project,
      name: body.name,
      actorEmail: c.get("userEmail"),
    });
    return c.json({ project: res.project, changed: res.changed });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

app.patch("/api/projects/:id/settings", async (c) => {
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  if (access.role !== "admin") {
    return c.json({ error: "Only project admins can change project settings" }, 403);
  }
  const { project } = access;
  if (project.status === "killed") {
    return c.json({ error: "Cannot modify a killed project" }, 400);
  }
  const body = (await c.req.json()) as {
    repoSlug?: string | null;
    maxOpenIssues?: number;
    maxHumanIssues?: number;
    status?: "active" | "paused";
    coordinatorEmail?: string | null;
  };

  if (
    body.status !== undefined &&
    body.status !== "active" &&
    body.status !== "paused"
  ) {
    return c.json({ error: 'Invalid status; expected "active" or "paused".' }, 400);
  }

  let nextCoordinatorColumn: string | null = project.coordinatorEmail ?? null;
  const prevEffectiveCoordinator = resolveProjectCoordinatorEmail(project);
  let nextEffectiveCoordinator = prevEffectiveCoordinator;

  if (body.coordinatorEmail !== undefined) {
    const requestedRaw =
      body.coordinatorEmail === null || !String(body.coordinatorEmail).trim()
        ? project.ownerEmail
        : String(body.coordinatorEmail);
    const normalizedCoordinator = normalizeEmail(requestedRaw);
    if (!isValidEmail(normalizedCoordinator)) {
      return c.json({ error: "Enter a valid admin email for coordinator" }, 400);
    }
    const targetRole = await getProjectMemberRole(
      c.env.DB,
      project,
      normalizedCoordinator,
    );
    if (targetRole !== "admin") {
      return c.json(
        { error: "Coordinator must be a project admin" },
        400,
      );
    }
    nextCoordinatorColumn = normalizedCoordinator;
    nextEffectiveCoordinator = normalizedCoordinator;
  }

  const coordinatorChanged =
    prevEffectiveCoordinator !== nextEffectiveCoordinator;

  const nextStatus = body.status ?? project.status;
  const actorEmail = c.get("userEmail");

  if (project.status === "paused" && nextStatus === "active") {
    const stripeConfigured = Boolean(c.env.STRIPE_SECRET_KEY?.trim());
    const adminEmail = c.env.ADMIN_EMAIL || DEFAULT_ADMIN_EMAIL;
    if (
      stripeConfigured &&
      !isUnlimitedUserEmail(project.ownerEmail, adminEmail, c.env.UNLIMITED_EMAILS)
    ) {
      const [billing, activeCount] = await Promise.all([
        getUserBilling(c.env.DB, project.ownerEmail),
        countActiveOwnedProjects(c.env.DB, project.ownerEmail),
      ]);
      const effectivePlan = resolveEffectivePlanId(billing);
      const planSpec = getPlanSpec(effectivePlan);
      if (
        planSpec.maxActiveProjects !== null &&
        activeCount >= planSpec.maxActiveProjects
      ) {
        captureServerEvent(c.env, getSafeExecutionCtx(c), {
          distinctId: actorEmail,
          event: "project_limit_reached",
          properties: { trigger: "resume_project" },
        });
        return c.json(
          {
            error:
              "Free plan includes 1 active project. Pause another project or upgrade to Pro ($5/mo) to resume this one.",
            code: "project_limit_reached",
          },
          402,
        );
      }
    }
  }

  const now = Date.now();
  await c.env.DB
    .prepare(
      `UPDATE projects
       SET repo_slug = ?, max_open_issues = ?, max_human_issues = ?, status = ?, coordinator_email = ?, updated_at = ?
       WHERE id = ?`,
    )
    .bind(
      body.repoSlug !== undefined ? body.repoSlug?.trim() || null : project.repoSlug,
      body.maxOpenIssues ?? project.maxOpenIssues,
      body.maxHumanIssues ?? project.maxHumanIssues,
      nextStatus,
      nextCoordinatorColumn,
      now,
      project.id,
    )
    .run();

  if (
    (project.status === "active" && nextStatus === "paused") ||
    coordinatorChanged
  ) {
    await Promise.all([
      clearProjectWatcher(c.env.DB, project.id).catch(() => {}),
      finishAllRunningAgentRuns(
        c.env.DB,
        project.id,
        coordinatorChanged
          ? `Coordinator switched to ${nextEffectiveCoordinator}`
          : "Project paused",
      ).catch(() => {}),
      c.env.DB
        .prepare("DELETE FROM agent_watchers WHERE project_id = ?")
        .bind(project.id)
        .run()
        .catch(() => {}),
    ]);
  }

  const action =
    project.status === "active" && nextStatus === "paused"
      ? "project.paused"
      : project.status === "paused" && nextStatus === "active"
        ? "project.resumed"
        : coordinatorChanged
          ? "project.coordinator_updated"
          : "project.updated";
  const summary =
    action === "project.paused"
      ? "Paused project"
      : action === "project.resumed"
        ? "Resumed project"
        : action === "project.coordinator_updated"
          ? `Switched coordinator to ${nextEffectiveCoordinator}`
          : "Updated project settings";

  await appendEvent(c.env.DB, {
    projectId: project.id,
    actor: actorEmail,
    action,
    summary,
    targetType: "project",
    targetId: project.id,
    ...(coordinatorChanged
      ? {
          metadata: {
            previousCoordinatorEmail: prevEffectiveCoordinator,
            coordinatorEmail: nextEffectiveCoordinator,
          },
        }
      : {}),
  });

  return c.json({ project: await getProjectById(c.env.DB, project.id) });
});

app.post("/api/projects/:id/doc", async (c) => {
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  if (project.status === "killed") {
    return c.json({ error: "Cannot edit a killed project" }, 400);
  }

  const body = (await c.req.json()) as {
    content?: string;
    commitMessage?: string;
    reason?: string;
    wakeClaire?: boolean;
    baseVersion?: number;
  };
  if (typeof body.content !== "string" || !body.content.trim()) {
    return c.json({ error: "Document content is required" }, 400);
  }
  if (hasConflictMarkers(body.content)) {
    return c.json(
      { error: "Resolve merge conflict markers (<<<<<<< / ======= / >>>>>>>) before saving." },
      400,
    );
  }

  const actorEmail = c.get("userEmail");
  await recordUserPresence(c.env.DB, actorEmail);

  let contentToCommit = body.content;
  let merged = false;
  let mergedFromVersion: number | null = null;
  let mergedWithVersion: number | null = null;

  const baseVersion =
    typeof body.baseVersion === "number" &&
    Number.isInteger(body.baseVersion) &&
    body.baseVersion > 0
      ? body.baseVersion
      : null;

  if (baseVersion != null) {
    const latest = await getLatestDocVersion(c.env.DB, project.id);
    if (latest && latest.version > baseVersion) {
      const baseDoc = await getDocVersionByNumber(
        c.env.DB,
        project.id,
        baseVersion,
      );
      if (baseDoc) {
        const mergeResult = mergeThreeWay(
          baseDoc.content,
          latest.content,
          body.content,
          {
            oursLabel: "Your draft",
            theirsLabel: `v${latest.version} (${latest.author})`,
          },
        );
        if (mergeResult.hasConflicts) {
          return c.json(
            {
              error: `Conflicting edits with v${latest.version} (${latest.author}). Resolve the ${mergeResult.conflictCount} conflict${mergeResult.conflictCount === 1 ? "" : "s"} in the editor and save again.`,
              conflict: true,
              latestVersion: latest.version,
              latestAuthor: latest.author,
              latestContent: latest.content,
              mergedContent: mergeResult.merged,
              conflictCount: mergeResult.conflictCount,
            },
            409,
          );
        }
        contentToCommit = mergeResult.merged;
        merged = true;
        mergedFromVersion = baseVersion;
        mergedWithVersion = latest.version;
      } else {
        return c.json(
          {
            error: `Document advanced to v${latest.version}. Reload and merge your changes before saving.`,
            conflict: true,
            latestVersion: latest.version,
            latestAuthor: latest.author,
            latestContent: latest.content,
            mergedContent: `<<<<<<< Your draft\n${body.content}\n=======\n${latest.content}\n>>>>>>> v${latest.version} (${latest.author})`,
            conflictCount: 1,
          },
          409,
        );
      }
    }
  }

  const { version, previous, event } = await commitDocVersion(
    c.env.DB,
    project.id,
    contentToCommit,
    actorEmail,
    {
      message: body.commitMessage,
      reason: body.reason,
    },
  );

  const refreshed = (await getProjectById(c.env.DB, project.id))!;
  const diff = previous
    ? formatUnifiedDiff(previous.content, version.content, {
        context: 2,
        maxChars: 6000,
      })
    : version.content;

  if (body.wakeClaire !== false && refreshed.status === "active") {
    await wakeProjectAgents(c.env, refreshed, {
      kind: "doc.updated",
      reason: `Document updated to doc@v${version.version}`,
      actorEmail,
      causeEventId: event.id,
      eventMetadata: {
        version: version.version,
        previousVersion: previous?.version ?? 0,
        commitMessage: version.commitMessage,
      },
      taskDescription: `Document updated to doc@v${version.version} ("${version.commitMessage}").\n\nDiff from v${previous?.version ?? 0}:\n\`\`\`diff\n${diff.slice(0, 6000)}\n\`\`\``,
    });
  }

  return c.json(
    {
      version,
      event,
      merged,
      mergedFromVersion,
      mergedWithVersion,
    },
    201,
  );
});

app.get("/api/projects/:id/models/facts", async (c) => {
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  const rawFilter = c.req.query("widgets")?.trim();
  const filterTitles = rawFilter
    ? rawFilter.split(",").map((s) => s.trim()).filter(Boolean)
    : null;
  const factsBundle = await collectProjectWidgetFacts(
    c.env,
    access.project.id,
    filterTitles,
  );
  return c.json(factsBundle);
});

app.post("/api/projects/:id/models/run", async (c) => {
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const body = (await c.req.json().catch(() => ({}))) as {
    code?: string;
    forceRefresh?: boolean;
  };
  if (typeof body.code !== "string" || !body.code.trim()) {
    return c.json({ error: "Model code is required" }, 400);
  }
  try {
    const { model, cached } = await runProjectDocumentModel(c.env, {
      projectId: project.id,
      code: body.code,
      forceRefresh: Boolean(body.forceRefresh),
    });
    const hasHardError =
      model.audit.errorCount > 0 || model.audit.unregisteredAxioms.length > 0;
    if (hasHardError) {
      const firstErr =
        model.diagnostics.find((d) => d.severity === "error")?.message ||
        (model.audit.unregisteredAxioms.length > 0
          ? `Unregistered assumption(s): ${model.audit.unregisteredAxioms.join(", ")}`
          : "Model verification failed");
      await recordGraphFailureAndMaybeWake(c.env, {
        project,
        kind: "model",
        code: body.code,
        title: model.title,
        errorMessage: firstErr,
        actorEmail: c.get("userEmail"),
        suppressWake: c.get("tokenScope") === "agent",
      }).catch(() => undefined);
    } else {
      await recordGraphSuccess(c.env.DB, project.id, "model", body.code);
    }
    return c.json({ model, cached });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (err instanceof ModelExecutionError) {
      await recordGraphFailureAndMaybeWake(c.env, {
        project,
        kind: "model",
        code: body.code,
        title: err.modelTitle,
        errorMessage: message,
        actorEmail: c.get("userEmail"),
        suppressWake: c.get("tokenScope") === "agent",
      }).catch(() => undefined);
    }
    return c.json({ error: message }, 400);
  }
});

app.post("/api/projects/:id/models/check", async (c) => {
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  const { project, role } = access;
  const isAgent = c.get("tokenScope") === "agent";
  if (!isAgent && role !== "admin") {
    return c.json({ error: "Only project admins or agents can check draft models" }, 403);
  }
  if (project.status === "killed") {
    return c.json({ error: "Cannot check models on a killed project" }, 400);
  }
  const body = (await c.req.json().catch(() => ({}))) as { code?: string };
  if (typeof body.code !== "string" || !body.code.trim()) {
    return c.json({ error: "Model code is required" }, 400);
  }
  try {
    const { model } = await runProjectDocumentModel(c.env, {
      projectId: project.id,
      code: body.code,
      allowDraft: true,
      forceRefresh: true,
    });
    return c.json({
      model,
      directives: parseModelDirectives(body.code),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return c.json({ error: message }, 400);
  }
});

app.post("/api/projects/:id/widgets/run", async (c) => {
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const body = (await c.req.json().catch(() => ({}))) as {
    code?: string;
    range?: WidgetRangeInput;
    forceRefresh?: boolean;
  };
  if (typeof body.code !== "string" || !body.code.trim()) {
    return c.json({ error: "Widget code is required" }, 400);
  }
  try {
    const rangeInput =
      body.range && typeof body.range === "object" ? body.range : undefined;
    const widget = await runProjectDocumentWidget(c.env, {
      projectId: project.id,
      code: body.code,
      range: rangeInput,
      forceRefresh: Boolean(body.forceRefresh),
    });
    await recordGraphSuccess(c.env.DB, project.id, "widget", body.code);
    const anomalyCheck = await maybeWakeOnMetricAnomaly(c.env, {
      project,
      code: body.code,
      data: widget,
      range: rangeInput,
      suppressWake: c.get("tokenScope") === "agent",
    }).catch(() => ({ woke: false, reason: "error", anomalies: [] }));
    return c.json({
      widget,
      ...(anomalyCheck.anomalies.length > 0
        ? { anomalies: anomalyCheck.anomalies }
        : {}),
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (err instanceof WidgetExecutionError) {
      await recordGraphFailureAndMaybeWake(c.env, {
        project,
        kind: "widget",
        code: body.code,
        title: err.widgetTitle,
        errorMessage: message,
        actorEmail: c.get("userEmail"),
        suppressWake: c.get("tokenScope") === "agent",
      }).catch(() => undefined);
    }
    return c.json({ error: message }, 400);
  }
});

app.post("/api/projects/:id/graphs/report-error", async (c) => {
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const body = (await c.req.json().catch(() => ({}))) as {
    kind?: string;
    code?: string;
    error?: string;
  };
  if (
    body.kind !== "mermaid" ||
    typeof body.code !== "string" ||
    !body.code.trim() ||
    typeof body.error !== "string" ||
    !body.error.trim()
  ) {
    return c.json(
      { error: "kind ('mermaid'), code, and error are required." },
      400,
    );
  }

  const normalizedCode = body.code.replace(/\r\n/g, "\n").trim();
  const latestDoc = await getLatestDocVersion(c.env.DB, project.id);
  if (
    !latestDoc ||
    !extractDocumentDiagramCodes(latestDoc.content).includes(normalizedCode)
  ) {
    return c.json({
      recorded: false,
      woke: false,
      reason: "not_in_latest_doc",
    });
  }

  const { title } = parseDiagramBlock(normalizedCode);
  const result = await recordGraphFailureAndMaybeWake(c.env, {
    project,
    kind: "mermaid",
    code: normalizedCode,
    title,
    errorMessage: body.error,
    actorEmail: c.get("userEmail"),
    suppressWake: c.get("tokenScope") === "agent",
  });
  return c.json(result);
});

const handleManualWake = async (c: AppContext) => {
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id") ?? "");
  if (!project) return c.json({ error: "Project not found" }, 404);
  if (project.status !== "active") {
    return c.json(
      { error: `Project is ${project.status}; agents cannot be woken.` },
      400,
    );
  }
  const body = (await c.req.json().catch(() => ({}))) as { prompt?: string };
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (prompt.length > MAX_DIRECT_WAKE_PROMPT_LENGTH) {
    return c.json(
      {
        error: `Message is too long (max ${MAX_DIRECT_WAKE_PROMPT_LENGTH.toLocaleString()} characters).`,
      },
      400,
    );
  }
  const payload = buildDirectWakePayload({ actorEmail, prompt });
  const result = await wakeProjectAgents(c.env, project, {
    kind: prompt ? "manual.request" : "manual.ping",
    reason: payload.reason,
    actorEmail,
    eventMetadata: payload.eventMetadata,
    taskDescription: payload.taskDescription,
  });
  return c.json(result);
};

app.post("/api/projects/:id/wake", handleManualWake);
app.post("/api/projects/:id/claire/wake", handleManualWake);

app.post("/api/projects/:id/movie-highlights/generate", async (c) => {
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  if (project.status !== "active") {
    return c.json(
      { error: `Project is ${project.status}; agents cannot be woken.` },
      400,
    );
  }
  const result = await wakeProjectAgents(c.env, project, {
    kind: "movie.highlights_requested",
    reason: "Curate project movie highlights",
    actorEmail,
    eventMetadata: { requestedBy: actorEmail, kind: "movie_highlights" },
    taskDescription: `Curate a 6–14 beat highlight reel for "${project.name}": read movie material, pick the key moments (directive, swarm, shipped, time_jump, metric, pivot) in plain English with a tweet-length tldr (<= 280 chars), eventIds, issueNumbers, and docVersion (highlights power both the Movie and the Highlights feed), and save them via save_movie_highlights.`,
  });
  return c.json(result);
});

app.post("/api/projects/:id/movie-share", async (c) => {
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const body = (await c.req.json().catch(() => ({}))) as {
    cutId?: string;
    ogImage?: string;
  };
  try {
    const { cutId, shareToken, sharedAt } = await enableProjectMovieShare(
      c.env.DB,
      project.id,
      body.cutId,
      body.ogImage,
    );
    const origin = resolveBaseUrl(c.env, new URL(c.req.url).origin);
    const shareUrl = `${origin}/m/${shareToken}`;
    await appendEvent(c.env.DB, {
      projectId: project.id,
      actor: actorEmail,
      action: "movie.shared",
      summary: "Enabled public link for project movie",
      metadata: { cutId, shareUrl },
    });
    return c.json({ cutId, shareToken, sharedAt, shareUrl });
  } catch (err) {
    return c.json(
      {
        error:
          err instanceof Error
            ? err.message
            : "Could not create public movie link.",
      },
      400,
    );
  }
});

app.delete("/api/projects/:id/movie-share", async (c) => {
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const body = (await c.req.json().catch(() => ({}))) as { cutId?: string };
  await disableProjectMovieShare(c.env.DB, project.id, body.cutId);
  await appendEvent(c.env.DB, {
    projectId: project.id,
    actor: actorEmail,
    action: "movie.unshared",
    summary: "Disabled public project movie link",
    metadata: body.cutId ? { cutId: body.cutId } : undefined,
  });
  return c.json({ ok: true });
});

app.delete("/api/projects/:id", async (c) => {
  const access = await getProjectAccess(c, c.req.param("id"));
  if (!access) return c.json({ error: "Project not found" }, 404);
  if (access.role !== "admin") {
    return c.json({ error: "Only project admins can delete a project" }, 403);
  }
  const { project } = access;
  const body = (await c.req.json().catch(() => ({}))) as {
    confirmName?: string;
  };
  if ((body.confirmName ?? "").trim() !== project.name) {
    return c.json(
      { error: `Type "${project.name}" exactly to confirm permanent deletion.` },
      400,
    );
  }
  await deleteProject(c.env, project);
  return c.json({ ok: true, deletedId: project.id });
});

app.post("/api/projects/:id/issues", async (c) => {
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  if (project.status === "killed") {
    return c.json({ error: "Cannot open issues on a killed project" }, 400);
  }

  const body = (await c.req.json().catch(() => ({}))) as {
    title?: string;
    body?: string;
    assignee?: string;
    assigneeType?: "human" | "bot";
    assigneeEmail?: string;
    parentIssueId?: string;
    parentIssueNumber?: number | string;
    tagLabel?: string | null;
    tagColor?: string | null;
    kind?: "goal_blocker" | "rule_violation";
    wakeClaire?: boolean;
  };
  const title = typeof body.title === "string" ? body.title.trim() : "";
  if (!title) {
    return c.json({ error: "Issue title is required" }, 400);
  }

  const rawAssignee = String(body.assignee ?? body.assigneeType ?? "human")
    .trim()
    .toLowerCase()
    .replace(/^@+/, "");
  const isHumanAssignee =
    !rawAssignee || rawAssignee === "human" || rawAssignee.includes("@");
  const assigneeType: AssigneeType = isHumanAssignee ? "human" : "bot";
  const assigneeLabel =
    assigneeType === "bot"
      ? rawAssignee === "bot" || rawAssignee === "coordinator" || rawAssignee === "agent"
        ? "agent"
        : rawAssignee.slice(0, 32)
      : rawAssignee.includes("@")
        ? rawAssignee
        : body.assigneeEmail?.trim() || actorEmail;

  const parentRef =
    body.parentIssueId?.trim() ||
    (body.parentIssueNumber != null && String(body.parentIssueNumber).trim() !== ""
      ? String(body.parentIssueNumber).trim()
      : "");
  let resolvedParentId: string | null = null;
  if (parentRef) {
    const parent = await resolveIssueByRef(c.env.DB, project.id, parentRef);
    if (!parent) {
      return c.json({ error: `Parent issue ${parentRef} not found` }, 404);
    }
    resolvedParentId = parent.id;
  }

  const kind: IssueKind =
    body.kind === "rule_violation" ? "rule_violation" : "goal_blocker";
  const issueBody = typeof body.body === "string" ? body.body.trim() : "";

  const res = await openIssue(c.env.DB, {
    project,
    actor: actorEmail,
    title,
    body: issueBody,
    kind,
    tagLabel: body.tagLabel ?? null,
    tagColor: body.tagColor ?? null,
    assigneeType,
    assigneeLabel,
    parentIssueId: resolvedParentId,
    bypassWip: true,
  });

  await Promise.all([
    markIssueRead(c.env.DB, {
      userEmail: actorEmail,
      projectId: project.id,
      issueId: res.issue.id,
      readAt: res.issue.createdAt,
    }),
    recordUserPresence(c.env.DB, actorEmail),
  ]);

  if (
    res.issue.assigneeType === "human" &&
    res.issue.assigneeLabel.toLowerCase() !== actorEmail.toLowerCase()
  ) {
    runInBackground(
      c,
      notifyUserAssignedPush(c.env, {
        project,
        issue: res.issue,
        reason: "opened",
        toEmail: res.issue.assigneeLabel,
      }),
    );
  }

  const directTargets =
    project.status === "active" && body.wakeClaire !== false
      ? await resolveIssueDirectWakeAgents(c.env.DB, {
          projectId: project.id,
          issueId: res.issue.id,
          assigneeType: res.issue.assigneeType,
          assigneeLabel: res.issue.assigneeLabel,
          text: `${res.issue.title}\n${res.issue.body}`,
        })
      : [];

  const wokeClaire =
    directTargets.length > 0 ||
    shouldWakeClaireOnHumanIssueOpen({
      projectStatus: project.status,
      assigneeType: res.issue.assigneeType,
      title: res.issue.title,
      body: res.issue.body,
      wakeClaire: body.wakeClaire,
    });

  if (wokeClaire) {
    const ownershipNote =
      res.issue.assigneeType === "human"
        ? `\n\nNote: This issue belongs to human ${res.issue.assigneeLabel}. Help only with what was asked and do NOT take over or close their issue unless explicitly told.`
        : "";
    const targets: Array<string | null> =
      directTargets.length > 0 ? directTargets : [null];
    for (let i = 0; i < targets.length; i++) {
      const targetAgent = targets[i];
      await wakeProjectAgents(c.env, project, {
        kind: "issue.human_opened",
        reason: `Opened #${res.issue.number}: ${res.issue.title.slice(0, 100)}`,
        actorEmail,
        causeEventId: res.event.id,
        skipLedgerEvent: i > 0,
        ...(targetAgent
          ? { targetAgent, deliveryMode: "direct" as const }
          : { deliveryMode: "claimable" as const }),
        eventMetadata: {
          issueId: res.issue.id,
          issueNumber: res.issue.number,
          issueTitle: res.issue.title,
          assigneeType: res.issue.assigneeType,
          assigneeLabel: res.issue.assigneeLabel,
        },
        taskDescription: `${actorEmail} opened issue #${res.issue.number} ("${res.issue.title}")${res.issue.assigneeType === "bot" ? " assigned to you" : ` (${res.issue.assigneeLabel})`}:\n\n"${res.issue.body}"${ownershipNote}`,
      });
    }
  }

  return c.json({ ...res, wokeClaire }, 201);
});

app.post("/api/projects/:id/issues/:issueId/comments", async (c) => {
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const existing = await resolveIssueByRef(
    c.env.DB,
    project.id,
    c.req.param("issueId"),
  );
  if (!existing) {
    return c.json({ error: `Issue ${c.req.param("issueId")} not found` }, 404);
  }
  const body = (await c.req.json()) as {
    body?: string;
    reassignToClaire?: boolean;
    reassignTo?: string;
    assigneeEmail?: string;
    wakeClaire?: boolean;
  };
  if (!body.body?.trim()) {
    return c.json({ error: "Comment body is required" }, 400);
  }

  const rawReassign =
    typeof body.reassignTo === "string"
      ? body.reassignTo.trim().toLowerCase().replace(/^@+/, "")
      : "";
  const reassignTo: AssigneeType | undefined =
    rawReassign === "human" || rawReassign.includes("@")
      ? "human"
      : rawReassign
        ? "bot"
        : body.reassignToClaire
          ? "bot"
          : undefined;
  const reassignLabel =
    reassignTo === "bot"
      ? rawReassign && rawReassign !== "bot" && rawReassign !== "coordinator" && rawReassign !== "agent"
        ? rawReassign.slice(0, 32)
        : existing.assigneeType === "bot" && existing.assigneeLabel
          ? existing.assigneeLabel
          : "agent"
      : rawReassign.includes("@")
        ? rawReassign
        : body.assigneeEmail?.trim()
          ? body.assigneeEmail.trim()
          : undefined;

  const res = await addIssueComment(c.env.DB, {
    projectId: project.id,
    issueId: existing.id,
    author: actorEmail,
    body: body.body,
    reassignTo,
    reassignLabel,
  });

  await recordUserPresence(c.env.DB, actorEmail);

  if (
    res.issue.assigneeType === "human" &&
    res.issue.assigneeLabel.toLowerCase() !== actorEmail.toLowerCase() &&
    (reassignTo === "human" ||
      existing.assigneeLabel.toLowerCase() !== res.issue.assigneeLabel.toLowerCase())
  ) {
    runInBackground(
      c,
      notifyUserAssignedPush(c.env, {
        project,
        issue: res.issue,
        comment: res.comment,
        reason: "reassigned",
        toEmail: res.issue.assigneeLabel,
      }),
    );
  }

  const directTargets =
    project.status === "active" && body.wakeClaire !== false
      ? await resolveIssueDirectWakeAgents(c.env.DB, {
          projectId: project.id,
          issueId: res.issue.id,
          assigneeType: res.issue.assigneeType,
          assigneeLabel: res.issue.assigneeLabel,
          text: body.body,
        })
      : [];

  const wokeClaire =
    directTargets.length > 0 ||
    shouldWakeClaireOnHumanComment({
      projectStatus: project.status,
      resultingAssigneeType: res.issue.assigneeType,
      body: body.body,
      wakeClaire: body.wakeClaire,
    });

  if (wokeClaire) {
    const isClosed = res.issue.status !== "open";
    const ownershipNote = isClosed
      ? `\n\nNote: Issue #${res.issue.number} is ${res.issue.status}. Run \`dcl issue read ${res.issue.number}\` if you need full thread context before replying or opening a follow-up issue.`
      : res.issue.assigneeType === "human"
        ? `\n\nNote: Issue #${res.issue.number} remains assigned to human ${res.issue.assigneeLabel}. Help only with what was asked and do NOT take over or close their issue unless explicitly told.`
        : "";
    const targets: Array<string | null> =
      directTargets.length > 0 ? directTargets : [null];
    for (let i = 0; i < targets.length; i++) {
      const targetAgent = targets[i];
      await wakeProjectAgents(c.env, project, {
        kind: "issue.human_replied",
        reason: `Reply on #${res.issue.number}: ${body.body.trim().slice(0, 100)}`,
        actorEmail,
        causeEventId: res.event.id,
        skipLedgerEvent: i > 0,
        ...(targetAgent
          ? { targetAgent, deliveryMode: "direct" as const }
          : { deliveryMode: "claimable" as const }),
        eventMetadata: {
          issueId: res.issue.id,
          issueNumber: res.issue.number,
          issueTitle: res.issue.title,
          issueStatus: res.issue.status,
          commentId: res.comment.id,
          assigneeType: res.issue.assigneeType,
          assigneeLabel: res.issue.assigneeLabel,
        },
        taskDescription: `${actorEmail} replied on ${isClosed ? `${res.issue.status} ` : ""}issue #${res.issue.number} ("${res.issue.title}"):\n\n"${body.body.trim()}"${ownershipNote}`,
      });
    }
  }

  return c.json({ ...res, wokeClaire }, 201);
});

app.post("/api/projects/:id/issues/:issueId/close", async (c) => {
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const existing = await resolveIssueByRef(
    c.env.DB,
    project.id,
    c.req.param("issueId"),
  );
  if (!existing) {
    return c.json({ error: `Issue ${c.req.param("issueId")} not found` }, 404);
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    summary?: string;
    reason?: string;
    closureReceipt?: string;
  };
  const summary = (body.summary ?? body.reason ?? "").trim();
  try {
    const res = await closeIssueByHuman(c.env.DB, {
      projectId: project.id,
      issueId: existing.id,
      actorEmail,
      summary,
      closureReceipt: body.closureReceipt ?? null,
    });
    await Promise.all([
      finishAgentRun(c.env.DB, {
        projectId: project.id,
        role: "worker",
        issueId: res.issue.id,
        status: "done",
        summary: `Closed by ${actorEmail}`,
      }),
      markIssueRead(c.env.DB, {
        userEmail: actorEmail,
        projectId: project.id,
        issueId: res.issue.id,
      }),
    ]);
    return c.json(res);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

app.post("/api/projects/:id/issues/:issueId/reopen", async (c) => {
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const existing = await resolveIssueByRef(
    c.env.DB,
    project.id,
    c.req.param("issueId"),
  );
  if (!existing) {
    return c.json({ error: `Issue ${c.req.param("issueId")} not found` }, 404);
  }
  try {
    const res = await reopenIssueByHuman(c.env.DB, {
      projectId: project.id,
      issueId: existing.id,
      actorEmail,
    });
    await markIssueRead(c.env.DB, {
      userEmail: actorEmail,
      projectId: project.id,
      issueId: res.issue.id,
    });
    return c.json(res);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

app.post("/api/projects/:id/issues/:issueId/override", async (c) => {
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const existing = await resolveIssueByRef(
    c.env.DB,
    project.id,
    c.req.param("issueId"),
  );
  if (!existing) {
    return c.json({ error: `Issue ${c.req.param("issueId")} not found` }, 404);
  }
  const body = (await c.req.json()) as { reason?: string };
  try {
    const res = await overrideIssueByHuman(c.env.DB, {
      projectId: project.id,
      issueId: existing.id,
      actorEmail,
      reason: body.reason ?? "",
    });
    await finishAgentRun(c.env.DB, {
      projectId: project.id,
      role: "worker",
      issueId: res.issue.id,
      status: "done",
      summary: "Overridden by owner",
    });
    return c.json(res);
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

app.post("/api/projects/:id/issues/read-all", async (c) => {
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const body = (await c.req.json().catch(() => ({}))) as {
    issueIds?: string[];
  };
  const readAt = await markAllIssuesRead(c.env.DB, {
    userEmail: actorEmail,
    projectId: project.id,
    issueIds: Array.isArray(body.issueIds) ? body.issueIds : undefined,
  });
  return c.json({ ok: true, readAt });
});

app.post("/api/projects/:id/issues/:issueId/acknowledge", async (c) => {
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const existing = await resolveIssueByRef(
    c.env.DB,
    project.id,
    c.req.param("issueId"),
  );
  if (!existing) {
    return c.json({ error: `Issue ${c.req.param("issueId")} not found` }, 404);
  }
  try {
    const res = await acknowledgeIssueNotification(c.env.DB, {
      userEmail: actorEmail,
      projectId: project.id,
      issueId: existing.id,
    });
    return c.json({ ok: true, ...res });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      404,
    );
  }
});

app.post("/api/projects/:id/issues/:issueId/snooze", async (c) => {
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const existing = await resolveIssueByRef(
    c.env.DB,
    project.id,
    c.req.param("issueId"),
  );
  if (!existing) {
    return c.json({ error: `Issue ${c.req.param("issueId")} not found` }, 404);
  }
  const body = (await c.req.json().catch(() => ({}))) as {
    snoozedUntil?: unknown;
  };
  const snoozedUntil = Number(body.snoozedUntil);
  const now = Date.now();
  const maxSnoozeMs = 366 * 24 * 3600_000;
  if (
    !Number.isFinite(snoozedUntil) ||
    snoozedUntil <= now ||
    snoozedUntil > now + maxSnoozeMs
  ) {
    return c.json(
      { error: "snoozedUntil must be a future timestamp within 1 year" },
      400,
    );
  }
  try {
    const res = await snoozeIssueForUser(c.env.DB, {
      userEmail: actorEmail,
      projectId: project.id,
      issueId: existing.id,
      snoozedUntil,
      now,
    });
    return c.json({ ok: true, ...res });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
});

app.post("/api/projects/:id/issues/:issueId/unsnooze", async (c) => {
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const existing = await resolveIssueByRef(
    c.env.DB,
    project.id,
    c.req.param("issueId"),
  );
  if (!existing) {
    return c.json({ error: `Issue ${c.req.param("issueId")} not found` }, 404);
  }
  try {
    await unsnoozeIssueForUser(c.env.DB, {
      userEmail: actorEmail,
      projectId: project.id,
      issueId: existing.id,
    });
    return c.json({ ok: true });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      404,
    );
  }
});

app.post("/api/projects/:id/issues/:issueId/read", async (c) => {
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const existing = await resolveIssueByRef(
    c.env.DB,
    project.id,
    c.req.param("issueId"),
  );
  if (!existing) {
    return c.json({ error: `Issue ${c.req.param("issueId")} not found` }, 404);
  }
  try {
    const lastReadAt = await markIssueRead(c.env.DB, {
      userEmail: actorEmail,
      projectId: project.id,
      issueId: existing.id,
    });
    return c.json({ ok: true, lastReadAt });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      404,
    );
  }
});

app.post("/api/projects/:id/issues/:issueId/unread", async (c) => {
  const actorEmail = c.get("userEmail");
  const project = await getOwnedProject(c, c.req.param("id"));
  if (!project) return c.json({ error: "Project not found" }, 404);
  const existing = await resolveIssueByRef(
    c.env.DB,
    project.id,
    c.req.param("issueId"),
  );
  if (!existing) {
    return c.json({ error: `Issue ${c.req.param("issueId")} not found` }, 404);
  }
  try {
    await markIssueUnread(c.env.DB, {
      userEmail: actorEmail,
      projectId: project.id,
      issueId: existing.id,
    });
    return c.json({ ok: true });
  } catch (err) {
    return c.json(
      { error: err instanceof Error ? err.message : String(err) },
      404,
    );
  }
});

// --- Agent Control Plane (tokens, state, SSE wake stream, locks, webhooks, schedules) ---
registerControlPlaneRoutes(app, { getProjectAccess, runInBackground });

// --- Remote Streamable HTTP MCP endpoint (strictly scoped per project + agent member) ---
registerMcpRoutes(app, { getProjectAccess, runInBackground });

const escapeHtmlAttr = (value: string): string =>
  value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

// Serve explainer videos (dark & light) with proper HTTP Range (206 Partial Content) support for Safari/iOS seeking
const EXPLAINER_VIDEO_PATHS = [
  "/declare-26-chats-explainer.mp4",
  "/declare-26-chats-explainer-light.mp4",
  "/declare-outliving-harnesses-explainer.mp4",
  "/declare-outliving-harnesses-explainer-light.mp4",
] as const;

for (const videoPath of EXPLAINER_VIDEO_PATHS) {
  app.on(["GET", "HEAD"], videoPath, async (c) => {
    const assetUrl = new URL(videoPath, c.req.url);
    const assetRes = await c.env.ASSETS.fetch(new Request(assetUrl.toString()));
    if (!assetRes.ok) return assetRes;

    const contentType = assetRes.headers.get("content-type") || "video/mp4";
    const etag = assetRes.headers.get("etag");
    const baseHeaders: Record<string, string> = {
      "Content-Type": contentType,
      "Accept-Ranges": "bytes",
      "Cache-Control": "public, max-age=86400",
      ...(etag ? { ETag: etag } : {}),
    };

    const rangeHeader = c.req.header("range");
    if (!rangeHeader) {
      const contentLength = assetRes.headers.get("content-length");
      if (contentLength) baseHeaders["Content-Length"] = contentLength;
      return new Response(c.req.method === "HEAD" ? null : assetRes.body, {
        status: 200,
        headers: baseHeaders,
      });
    }

    const bytes = await assetRes.arrayBuffer();
    const total = bytes.byteLength;
    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (!match || (!match[1] && !match[2])) {
      return new Response(null, {
        status: 416,
        headers: { ...baseHeaders, "Content-Range": `bytes */${total}` },
      });
    }

    let start: number;
    let end: number;
    if (!match[1]) {
      const suffix = Number.parseInt(match[2], 10);
      if (!Number.isFinite(suffix) || suffix <= 0) {
        return new Response(null, {
          status: 416,
          headers: { ...baseHeaders, "Content-Range": `bytes */${total}` },
        });
      }
      start = Math.max(0, total - suffix);
      end = total - 1;
    } else {
      start = Number.parseInt(match[1], 10);
      end = match[2] ? Math.min(total - 1, Number.parseInt(match[2], 10)) : total - 1;
    }

    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= total || start > end) {
      return new Response(null, {
        status: 416,
        headers: { ...baseHeaders, "Content-Range": `bytes */${total}` },
      });
    }

    const chunk = bytes.slice(start, end + 1);
    return new Response(c.req.method === "HEAD" ? null : chunk, {
      status: 206,
      headers: {
        ...baseHeaders,
        "Content-Range": `bytes ${start}-${end}/${total}`,
        "Content-Length": String(chunk.byteLength),
      },
    });
  });
}

// Serve crawler files directly with explicit content types (never SPA HTML fallback)
const buildDefaultRobotsTxt = (origin: string): string =>
  [
    "User-agent: *",
    "Allow: /",
    "Allow: /how-it-works",
    "Allow: /blog",
    "Disallow: /api/",
    "Disallow: /auth/",
    "Disallow: /projects/",
    "Disallow: /hooks/",
    "",
    `Sitemap: ${origin}/sitemap.xml`,
    "",
  ].join("\n");

const PUBLIC_SITEMAP_LASTMOD = "2026-12-31";

const buildDefaultSitemapXml = (origin: string): string =>
  [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    "  <url>",
    `    <loc>${origin}/</loc>`,
    `    <lastmod>${PUBLIC_SITEMAP_LASTMOD}</lastmod>`,
    "    <changefreq>weekly</changefreq>",
    "    <priority>1.0</priority>",
    "  </url>",
    "  <url>",
    `    <loc>${origin}/how-it-works</loc>`,
    `    <lastmod>${PUBLIC_SITEMAP_LASTMOD}</lastmod>`,
    "    <changefreq>monthly</changefreq>",
    "    <priority>0.8</priority>",
    "  </url>",
    "  <url>",
    `    <loc>${origin}/blog</loc>`,
    `    <lastmod>${PUBLIC_SITEMAP_LASTMOD}</lastmod>`,
    "    <changefreq>weekly</changefreq>",
    "    <priority>0.8</priority>",
    "  </url>",
    ...BLOG_POSTS.flatMap((post) => [
      "  <url>",
      `    <loc>${origin}/blog/${post.slug}</loc>`,
      `    <lastmod>${post.datePublished}</lastmod>`,
      "    <changefreq>monthly</changefreq>",
      "    <priority>0.7</priority>",
      "  </url>",
    ]),
    "</urlset>",
    "",
  ].join("\n");

app.on(["GET", "HEAD"], "/robots.txt", async (c) => {
  const origin = resolveBaseUrl(c.env, new URL(c.req.url).origin);
  let body = buildDefaultRobotsTxt(origin);
  try {
    const assetUrl = new URL("/robots.txt", c.req.url);
    const assetRes = await c.env.ASSETS.fetch(new Request(assetUrl.toString()));
    const ct = (assetRes.headers.get("content-type") ?? "").toLowerCase();
    if (assetRes.ok && !ct.includes("text/html")) {
      body = await assetRes.text();
    }
  } catch {
    // Fall back to default robots.txt
  }
  return new Response(c.req.method === "HEAD" ? null : body, {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
});

app.on(["GET", "HEAD"], "/sitemap.xml", async (c) => {
  const origin = resolveBaseUrl(c.env, new URL(c.req.url).origin);
  let body = buildDefaultSitemapXml(origin);
  try {
    const assetUrl = new URL("/sitemap.xml", c.req.url);
    const assetRes = await c.env.ASSETS.fetch(new Request(assetUrl.toString()));
    const ct = (assetRes.headers.get("content-type") ?? "").toLowerCase();
    if (assetRes.ok && !ct.includes("text/html")) {
      body = await assetRes.text();
    }
  } catch {
    // Fall back to default sitemap.xml
  }
  return new Response(c.req.method === "HEAD" ? null : body, {
    status: 200,
    headers: {
      "Content-Type": "application/xml; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
});

// Project-specific movie-frame social preview image (1200x630)
app.get("/m/:token/og.png", async (c) => {
  const token = c.req.param("token");
  const img = await getPublicMovieOgImageByShareToken(c.env.DB, token).catch(
    () => null,
  );
  if (img) {
    return new Response(img.bytes.buffer as ArrayBuffer, {
      status: 200,
      headers: {
        "Content-Type": img.mimeType,
        "Cache-Control": "public, max-age=3600",
      },
    });
  }
  const fallbackUrl = new URL("/og.png", c.req.url);
  return c.env.ASSETS.fetch(new Request(fallbackUrl.toString()));
});

// Public shared project movie link with dynamic Open Graph preview tags
app.get("/m/:token", async (c) => {
  const token = c.req.param("token");
  const indexUrl = new URL("/index.html", c.req.url);
  const assetRes = await c.env.ASSETS.fetch(new Request(indexUrl.toString()));
  if (!assetRes.ok) return assetRes;

  const meta = await getPublicMovieMetaByShareToken(c.env.DB, token).catch(
    () => null,
  );
  if (!meta) return assetRes;

  const html = await assetRes.text();
  const origin = resolveBaseUrl(c.env, new URL(c.req.url).origin);
  const title = `${meta.projectName} — Project Movie · declare`;
  const description =
    meta.subtitle ||
    `Watch the AI-curated highlight reel of ${meta.projectName} on declare.`;
  const shareUrl = `${origin}/m/${encodeURIComponent(token)}`;
  const ogImageUrl = meta.hasOgImage
    ? `${origin}/m/${encodeURIComponent(token)}/og.png?v=${meta.sharedAt || 1}`
    : `${origin}/og.png`;
  const ogImageType = meta.ogImageMime || "image/png";
  const ogImageAlt = `${meta.projectName} — Project Movie frame`;

  const escTitle = escapeHtmlAttr(title);
  const escDesc = escapeHtmlAttr(description);
  const escUrl = escapeHtmlAttr(shareUrl);
  const escImg = escapeHtmlAttr(ogImageUrl);
  const escImgAlt = escapeHtmlAttr(ogImageAlt);

  const updatedHtml = html
    .replace(/<title>[^<]*<\/title>/i, `<title>${escTitle}</title>`)
    .replace(
      /<meta\s+name="description"[^>]*>/i,
      `<meta name="description" content="${escDesc}" />`,
    )
    .replace(
      /<link\s+rel="canonical"[^>]*>/i,
      `<link rel="canonical" href="${escUrl}" />`,
    )
    .replace(
      /<meta\s+property="og:url"[^>]*>/i,
      `<meta property="og:url" content="${escUrl}" />`,
    )
    .replace(
      /<meta\s+property="og:title"[^>]*>/i,
      `<meta property="og:title" content="${escTitle}" />`,
    )
    .replace(
      /<meta\s+property="og:description"[^>]*>/i,
      `<meta property="og:description" content="${escDesc}" />`,
    )
    .replace(
      /<meta\s+property="og:image"[^>]*>/i,
      `<meta property="og:image" content="${escImg}" />`,
    )
    .replace(
      /<meta\s+property="og:image:secure_url"[^>]*>/i,
      `<meta property="og:image:secure_url" content="${escImg}" />`,
    )
    .replace(
      /<meta\s+property="og:image:type"[^>]*>/i,
      `<meta property="og:image:type" content="${ogImageType}" />`,
    )
    .replace(
      /<meta\s+property="og:image:alt"[^>]*>/i,
      `<meta property="og:image:alt" content="${escImgAlt}" />`,
    )
    .replace(
      /<meta\s+name="twitter:title"[^>]*>/i,
      `<meta name="twitter:title" content="${escTitle}" />`,
    )
    .replace(
      /<meta\s+name="twitter:description"[^>]*>/i,
      `<meta name="twitter:description" content="${escDesc}" />`,
    )
    .replace(
      /<meta\s+name="twitter:image"[^>]*>/i,
      `<meta name="twitter:image" content="${escImg}" />`,
    )
    .replace(
      /<meta\s+name="twitter:image:alt"[^>]*>/i,
      `<meta name="twitter:image:alt" content="${escImgAlt}" />`,
    );

  const headers = new Headers(assetRes.headers);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "no-store");
  return new Response(updatedHtml, { status: 200, headers });
});

const fetchCliVersionLabel = async (c: AppContext): Promise<string> => {
  try {
    const versionUrl = new URL("/cli/version.json", c.req.url);
    const assetRes = await c.env.ASSETS.fetch(new Request(versionUrl.toString()));
    if (assetRes.ok) {
      const meta = (await assetRes.json()) as {
        label?: string;
        version?: string;
      };
      const label = meta.label?.trim() || meta.version?.trim();
      if (label) return label;
    }
  } catch {
    // Fall back to package.json version if asset metadata is unavailable
  }
  return pkg.version;
};

const trackInstallScriptDownload = async (
  c: AppContext,
  os: "unix" | "windows",
) => {
  if (!c.env.POSTHOG_PROJECT_TOKEN?.trim()) return;
  const rawIp =
    c.req.header("cf-connecting-ip") ||
    c.req.header("x-forwarded-for")?.split(",")[0];
  const ip = rawIp?.trim();
  const distinctId = ip
    ? `anon_${(await sha256Hex(`install:${ip}`)).slice(0, 16)}`
    : "anonymous";
  captureServerEvent(c.env, getSafeExecutionCtx(c), {
    distinctId,
    event: "install_script_downloaded",
    properties: { os },
  });
};

// CLI installer scripts (macOS/Linux: curl -fsSL <origin>/install.sh | sh, Windows: irm <origin>/install.ps1 | iex)
app.get("/install.sh", async (c) => {
  const origin = resolveBaseUrl(c.env, new URL(c.req.url).origin);
  const version = await fetchCliVersionLabel(c);
  await trackInstallScriptDownload(c, "unix");
  return new Response(buildCliInstallScript(origin, version), {
    status: 200,
    headers: {
      "Content-Type": "text/x-shellscript; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
});

app.get("/install.ps1", async (c) => {
  const origin = resolveBaseUrl(c.env, new URL(c.req.url).origin);
  const version = await fetchCliVersionLabel(c);
  await trackInstallScriptDownload(c, "windows");
  return new Response(buildCliInstallPowerShellScript(origin, version), {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
});

const respondLlmsMarkdown = (markdown: string) =>
  new Response(markdown, {
    status: 200,
    headers: {
      "Content-Type": "text/markdown; charset=utf-8",
      "Cache-Control": "public, max-age=300",
    },
  });

const fetchSkillMarkdown = async (c: AppContext): Promise<string | null> => {
  const skillUrl = new URL("/cli/SKILL.md", c.req.url);
  const assetRes = await c.env.ASSETS.fetch(new Request(skillUrl.toString()));
  if (!assetRes.ok) return null;
  return assetRes.text();
};

// LLM-friendly documentation generated directly from the single-source SKILL.md
app.get("/llms.txt", async (c) => {
  const skillMarkdown = await fetchSkillMarkdown(c);
  if (!skillMarkdown) return c.text("Documentation unavailable", 503);
  const origin = resolveBaseUrl(c.env, new URL(c.req.url).origin);
  return respondLlmsMarkdown(buildLlmsTxt(skillMarkdown, origin));
});

app.get("/llms-human.txt", (c) => {
  const origin = resolveBaseUrl(c.env, new URL(c.req.url).origin);
  return respondLlmsMarkdown(buildHumanLlmsTxt(origin));
});

app.get("/llms-agent.txt", async (c) => {
  const skillMarkdown = await fetchSkillMarkdown(c);
  if (!skillMarkdown) return c.text("Documentation unavailable", 503);
  const origin = resolveBaseUrl(c.env, new URL(c.req.url).origin);
  return respondLlmsMarkdown(buildAgentLlmsTxt(skillMarkdown, origin));
});

app.get("/llms-integrations.txt", (c) => {
  const origin = resolveBaseUrl(c.env, new URL(c.req.url).origin);
  return respondLlmsMarkdown(buildIntegrationsLlmsTxt(origin));
});

interface PublicPageMeta {
  title: string;
  description: string;
  canonicalUrl: string;
  ogType: "website" | "article";
  imageUrl: string;
  imageAlt?: string;
  jsonLd?: Record<string, unknown>;
}

const rewriteIndexHtmlMeta = (html: string, meta: PublicPageMeta): string => {
  const escTitle = escapeHtmlAttr(meta.title);
  const escDesc = escapeHtmlAttr(meta.description);
  const escUrl = escapeHtmlAttr(meta.canonicalUrl);
  const escType = escapeHtmlAttr(meta.ogType);
  const escImg = escapeHtmlAttr(meta.imageUrl);
  const escImgAlt = escapeHtmlAttr(meta.imageAlt ?? meta.title);

  let updatedHtml = html
    .replace(/<title>[^<]*<\/title>/i, () => `<title>${escTitle}</title>`)
    .replace(
      /<meta\s+name="description"[^>]*>/i,
      () => `<meta name="description" content="${escDesc}" />`,
    )
    .replace(
      /<link\s+rel="canonical"[^>]*>/i,
      () => `<link rel="canonical" href="${escUrl}" />`,
    )
    .replace(
      /<meta\s+property="og:type"[^>]*>/i,
      () => `<meta property="og:type" content="${escType}" />`,
    )
    .replace(
      /<meta\s+property="og:url"[^>]*>/i,
      () => `<meta property="og:url" content="${escUrl}" />`,
    )
    .replace(
      /<meta\s+property="og:title"[^>]*>/i,
      () => `<meta property="og:title" content="${escTitle}" />`,
    )
    .replace(
      /<meta\s+property="og:description"[^>]*>/i,
      () => `<meta property="og:description" content="${escDesc}" />`,
    )
    .replace(
      /<meta\s+property="og:image"[^>]*>/i,
      () => `<meta property="og:image" content="${escImg}" />`,
    )
    .replace(
      /<meta\s+property="og:image:secure_url"[^>]*>/i,
      () => `<meta property="og:image:secure_url" content="${escImg}" />`,
    )
    .replace(
      /<meta\s+property="og:image:alt"[^>]*>/i,
      () => `<meta property="og:image:alt" content="${escImgAlt}" />`,
    )
    .replace(
      /<meta\s+name="twitter:title"[^>]*>/i,
      () => `<meta name="twitter:title" content="${escTitle}" />`,
    )
    .replace(
      /<meta\s+name="twitter:description"[^>]*>/i,
      () => `<meta name="twitter:description" content="${escDesc}" />`,
    )
    .replace(
      /<meta\s+name="twitter:image"[^>]*>/i,
      () => `<meta name="twitter:image" content="${escImg}" />`,
    )
    .replace(
      /<meta\s+name="twitter:image:alt"[^>]*>/i,
      () => `<meta name="twitter:image:alt" content="${escImgAlt}" />`,
    );

  if (meta.jsonLd) {
    const serializedJsonLd = JSON.stringify(meta.jsonLd, null, 2).replace(
      /</g,
      "\\u003c",
    );
    updatedHtml = updatedHtml.replace(
      /<script\s+type="application\/ld\+json">[\s\S]*?<\/script>/i,
      () =>
        `<script type="application/ld+json">\n${serializedJsonLd}\n    </script>`,
    );
  }

  return updatedHtml;
};

const servePublicPageWithMeta = async (
  c: AppContext,
  buildMeta: (origin: string) => PublicPageMeta | null,
): Promise<Response> => {
  const indexUrl = new URL("/index.html", c.req.url);
  const assetRes = await c.env.ASSETS.fetch(new Request(indexUrl.toString()));
  if (!assetRes.ok) return assetRes;

  const origin = resolveBaseUrl(c.env, new URL(c.req.url).origin);
  const meta = buildMeta(origin);
  if (!meta) return assetRes;

  const html = await assetRes.text();
  const updatedHtml = rewriteIndexHtmlMeta(html, meta);

  const headers = new Headers(assetRes.headers);
  headers.set("Content-Type", "text/html; charset=utf-8");
  headers.set("Cache-Control", "public, max-age=300");
  return new Response(updatedHtml, { status: 200, headers });
};

const handleHowItWorksPage = (c: AppContext) =>
  servePublicPageWithMeta(c, (origin) => ({
    title: "How it works — declare",
    description:
      "Define Constraints, Goals, and Strategy in a living Markdown wiki, connect your own AI coding agent via dcl watch, and review condensed issues with receipts.",
    canonicalUrl: `${origin}/how-it-works`,
    ogType: "website",
    imageUrl: `${origin}/og.png`,
  }));

const handleBlogIndexPage = (c: AppContext) =>
  servePublicPageWithMeta(c, (origin) => ({
    title: "Blog — declare",
    description:
      "Essays on declarative AI agent control: moving from dozens of chat threads to a living wiki, condensed issues, and autonomous reconciliation.",
    canonicalUrl: `${origin}/blog`,
    ogType: "website",
    imageUrl: `${origin}/og.png`,
  }));

const handleBlogPostPage = (c: AppContext) => {
  const slug = (c.req.param("slug") ?? "").trim();
  const post = findBlogPostBySlug(slug);
  return servePublicPageWithMeta(c, (origin) => {
    if (!post) return null;
    const postUrl = `${origin}/blog/${encodeURIComponent(post.slug)}`;
    const imageUrl = `${origin}/og.png`;
    return {
      title: `${post.title} — declare`,
      description: post.description,
      canonicalUrl: postUrl,
      ogType: "article",
      imageUrl,
      jsonLd: {
        "@context": "https://schema.org",
        "@type": "BlogPosting",
        headline: post.title,
        description: post.description,
        datePublished: post.datePublished,
        url: postUrl,
        mainEntityOfPage: {
          "@type": "WebPage",
          "@id": postUrl,
        },
        image: imageUrl,
        author: {
          "@type": "Person",
          name: "Uri Valevski",
          url: "https://uriv.me",
        },
        publisher: {
          "@type": "Organization",
          name: "declare",
          url: `${origin}/`,
          logo: {
            "@type": "ImageObject",
            url: imageUrl,
          },
        },
      },
    };
  });
};

// Public content routes with route-specific canonical, Open Graph, Twitter, and JSON-LD metadata
app.get("/how-it-works", handleHowItWorksPage);
app.get("/how-it-works/", handleHowItWorksPage);
app.get("/blog", handleBlogIndexPage);
app.get("/blog/", handleBlogIndexPage);
app.get("/blog/:slug", handleBlogPostPage);
app.get("/blog/:slug/", handleBlogPostPage);

// Fallback to static SPA assets
app.all("*", (c) => c.env.ASSETS.fetch(c.req.raw));

export default {
  fetch: app.fetch,
  scheduled: async (_event: ScheduledEvent, env: Env, ctx: ExecutionContext) => {
    ctx.waitUntil(runCronTick(env));
  },
};
