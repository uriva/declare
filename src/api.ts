import type {
  AgentMember,
  AgentRole,
  AgentRun,
  ApiTokenInfo,
  ApiTokenScope,
  AssignedIssueSummary,
  BillingStatus,
  BoardMessage,
  ChatMessage,
  CrossProjectLiveLine,
  DocVersion,
  HighlightFeedItem,
  Issue,
  IssueComment,
  ModelResult,
  OAuthTokenAuthMethod,
  Project,
  ProjectAgent,
  ProjectChatState,
  ProjectDetail,
  ProjectLiveDelta,
  ProjectLock,
  ProjectMedia,
  ProjectMember,
  ProjectMemberRole,
  ProjectSchedule,
  ProjectSummary,
  ProjectWebhook,
  PublicMoviePayload,
  SharedFile,
  VaultAccessLog,
  VaultSecret,
} from "./types";
import type { WidgetMetricData, WidgetRangeInput } from "./lib/widgetSpec";
import type { AnalyticsConfig } from "./lib/analytics";

export type CommitDocResult =
  | {
      status: "saved";
      version: DocVersion;
      merged: boolean;
      mergedFromVersion: number | null;
      mergedWithVersion: number | null;
    }
  | {
      status: "conflict";
      error: string;
      latestVersion: number;
      latestAuthor: string;
      latestContent: string;
      mergedContent: string;
      conflictCount: number;
    };

export class ApiError extends Error {
  readonly status: number;
  readonly code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export function isProjectLimitError(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    (err.code === "project_limit_reached" ||
      err.code === "collaborator_limit_reached" ||
      err.status === 402)
  );
}

const request = async <T>(
  path: string,
  options?: RequestInit,
): Promise<T> => {
  const res = await fetch(path, {
    credentials: "include",
    cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      ...(options?.headers ?? {}),
    },
    ...options,
  });
  const data = (await res.json().catch(() => ({}))) as T & {
    error?: string;
    code?: unknown;
  };
  if (!res.ok) {
    const message = data.error || `Request failed (${res.status})`;
    const code = typeof data?.code === "string" ? data.code : undefined;
    throw new ApiError(message, res.status, code);
  }
  return data;
};

export const api = {
  me: () =>
    request<{
      authenticated: boolean;
      email: string | null;
      analytics?: AnalyticsConfig | null;
    }>("/api/auth/me"),
  requestMagicLink: (email: string, next?: string) =>
    request<{ ok: boolean; email: string }>("/api/auth/request-link", {
      method: "POST",
      body: JSON.stringify({ email, next }),
    }),
  verifyLoginCode: (email: string, code: string, next?: string) =>
    request<{ ok: boolean; email: string; next: string }>(
      "/api/auth/verify-code",
      {
        method: "POST",
        body: JSON.stringify({ email, code, next }),
      },
    ),
  logout: () => request<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  exportAccountData: async (): Promise<{ blob: Blob; filename: string }> => {
    const res = await fetch("/api/account/export?download=1", {
      credentials: "include",
      cache: "no-store",
    });
    if (!res.ok) {
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        code?: unknown;
      };
      throw new ApiError(
        data.error || `Export failed (${res.status})`,
        res.status,
        typeof data.code === "string" ? data.code : undefined,
      );
    }
    const disposition = res.headers.get("content-disposition") ?? "";
    const match = /filename="([^"]+)"/i.exec(disposition);
    const filename =
      match?.[1] ||
      `declare-export-${new Date().toISOString().slice(0, 10)}.json`;
    const blob = await res.blob();
    return { blob, filename };
  },
  getBillingStatus: () => request<BillingStatus>("/api/billing/status"),
  createCheckoutSession: (plan: "pro") =>
    request<{ url: string }>("/api/billing/checkout", {
      method: "POST",
      body: JSON.stringify({ plan }),
    }),
  createBillingPortalSession: () =>
    request<{ url: string }>("/api/billing/portal", { method: "POST" }),
  listTokens: (projectId?: string) =>
    request<{ tokens: ApiTokenInfo[] }>(
      projectId
        ? `/api/tokens?projectId=${encodeURIComponent(projectId)}`
        : "/api/tokens",
    ),
  createToken: (input: {
    name: string;
    projectId?: string | null;
    scope?: ApiTokenScope;
  }) =>
    request<{ token: string; info: ApiTokenInfo }>("/api/tokens", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  revokeToken: (tokenId: string) =>
    request<{ ok: boolean }>(`/api/tokens/${encodeURIComponent(tokenId)}`, {
      method: "DELETE",
    }),
  revokeProjectToken: (projectId: string, tokenId: string) =>
    request<{ ok: boolean }>(
      `/api/projects/${encodeURIComponent(projectId)}/tokens/${encodeURIComponent(tokenId)}`,
      { method: "DELETE" },
    ),
  listLocks: (projectId: string) =>
    request<{ locks: ProjectLock[] }>(`/api/projects/${projectId}/locks`),
  releaseLock: (projectId: string, scope: string) =>
    request<{ released: boolean }>(`/api/projects/${projectId}/locks/release`, {
      method: "POST",
      body: JSON.stringify({ scope, force: true }),
    }),
  listWebhooks: (projectId: string) =>
    request<{ webhooks: ProjectWebhook[] }>(`/api/projects/${projectId}/webhooks`),
  deleteWebhook: (projectId: string, webhookId: string) =>
    request<{ ok: boolean }>(
      `/api/projects/${projectId}/webhooks/${encodeURIComponent(webhookId)}`,
      { method: "DELETE" },
    ),
  listSchedules: (projectId: string) =>
    request<{ schedules: ProjectSchedule[] }>(`/api/projects/${projectId}/schedules`),
  deleteSchedule: (projectId: string, scheduleId: string) =>
    request<{ ok: boolean }>(
      `/api/projects/${projectId}/schedules/${encodeURIComponent(scheduleId)}`,
      { method: "DELETE" },
    ),
  getPushPublicKey: () =>
    request<{ publicKey: string }>("/api/push/public-key"),
  subscribePush: (subscription: {
    endpoint: string;
    keys: { p256dh: string; auth: string };
  }) =>
    request<{ ok: boolean }>("/api/push/subscribe", {
      method: "POST",
      body: JSON.stringify(subscription),
    }),
  unsubscribePush: (endpoint: string) =>
    request<{ ok: boolean }>("/api/push/subscribe", {
      method: "DELETE",
      body: JSON.stringify({ endpoint }),
    }),

  listProjects: () =>
    request<{
      projects: ProjectSummary[];
      assignedIssues?: AssignedIssueSummary[];
      liveActivity?: CrossProjectLiveLine[];
    }>("/api/projects"),
  listHighlightsFeed: (opts?: { limit?: number; project?: string }) => {
    const qs = new URLSearchParams();
    if (opts?.limit != null) qs.set("limit", String(opts.limit));
    if (opts?.project) qs.set("project", opts.project);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{ items: HighlightFeedItem[]; hasMore: boolean }>(
      `/api/highlights${suffix}`,
    );
  },
  markHighlightsSeen: (items: Array<{ id: string; projectId: string }>) =>
    request<{ ok: boolean; seenAt: number; count: number }>(
      "/api/highlights/seen",
      {
        method: "POST",
        body: JSON.stringify({ items }),
      },
    ),
  markHighlightsSeenKeepalive: (
    items: Array<{ id: string; projectId: string }>,
  ) => {
    if (items.length === 0) return;
    try {
      void fetch("/api/highlights/seen", {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        keepalive: true,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ items }),
      }).catch(() => {});
    } catch {
      // ignore unload network errors
    }
  },
  markHighlightsUnseen: (ids: string[]) =>
    request<{ ok: boolean; count: number }>("/api/highlights/unseen", {
      method: "POST",
      body: JSON.stringify({ ids }),
    }),
  createProject: (input: { name: string; initialContent?: string }) =>
    request<{ project: Project }>("/api/projects", {
      method: "POST",
      body: JSON.stringify(input),
    }),
  getProject: (id: string) => request<ProjectDetail>(`/api/projects/${id}`),
  fetchProjectLive: (
    projectId: string,
    opts?: { sinceEventId?: string | null; sinceBoardSeq?: number | null },
  ) => {
    const qs = new URLSearchParams();
    if (opts?.sinceEventId) qs.set("sinceEventId", opts.sinceEventId);
    if (
      typeof opts?.sinceBoardSeq === "number" &&
      Number.isFinite(opts.sinceBoardSeq) &&
      opts.sinceBoardSeq >= 0
    ) {
      qs.set("sinceBoardSeq", String(Math.floor(opts.sinceBoardSeq)));
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<ProjectLiveDelta>(
      `/api/projects/${encodeURIComponent(projectId)}/live${suffix}`,
    );
  },
  fetchProjectAgents: (projectId: string) =>
    request<{ agents: ProjectAgent[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/agents`,
    ),
  controlProjectAgent: (
    projectId: string,
    name: string,
    input: { action: "cancel" | "kill" | "switch_model"; model?: string },
  ) =>
    request<{ ok?: boolean; agent?: ProjectAgent; controlId?: number }>(
      `/api/projects/${encodeURIComponent(projectId)}/agents/${encodeURIComponent(name)}/control`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),
  fetchProjectBoard: (
    projectId: string,
    opts?: {
      since?: number;
      seqs?: number[];
      channel?: string;
      limit?: number;
    },
  ) => {
    const qs = new URLSearchParams();
    if (typeof opts?.since === "number" && Number.isFinite(opts.since)) {
      qs.set("since", String(Math.floor(opts.since)));
    }
    if (opts?.seqs && opts.seqs.length > 0) {
      qs.set("seqs", opts.seqs.join(","));
    }
    if (opts?.channel) qs.set("channel", opts.channel);
    if (typeof opts?.limit === "number" && Number.isFinite(opts.limit)) {
      qs.set("limit", String(Math.floor(opts.limit)));
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{
      messages: BoardMessage[];
      head?: number;
      latestSeq?: number;
    }>(`/api/projects/${encodeURIComponent(projectId)}/board${suffix}`);
  },
  postProjectBoard: (
    projectId: string,
    input: { text: string; channel?: string; issueNumber?: number | null },
  ) =>
    request<{ message: BoardMessage; wokenAgents?: string[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/board`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),
  renameProject: (projectId: string, name: string) =>
    request<{ project: Project; changed?: boolean }>(
      `/api/projects/${projectId}`,
      {
        method: "PATCH",
        body: JSON.stringify({ name }),
      },
    ),
  upsertSecret: (
    projectId: string,
    input: {
      name: string;
      value: string;
      hosts: string[];
      allowedAgents?: string[] | null;
    },
  ) =>
    request<{ secret: VaultSecret }>(`/api/projects/${projectId}/secrets`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  batchSecrets: (
    projectId: string,
    input: {
      secrets?: Array<{ name: string; value: string; hosts?: string[] }>;
      hostUpdates?: Array<{
        secretId?: string;
        secretName?: string;
        addHosts?: string[];
        hosts?: string[];
      }>;
      issueId?: string;
      wake?: boolean;
    },
  ) =>
    request<{
      secrets: VaultSecret[];
      updatedHostSecrets: VaultSecret[];
      issue?: Issue;
      comment?: IssueComment;
    }>(`/api/projects/${projectId}/secrets/batch`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  startOAuth: (
    projectId: string,
    input: {
      name: string;
      provider?: string;
      authorizeUrl?: string;
      tokenUrl?: string;
      clientId: string;
      clientSecret?: string;
      scopes?: string[] | string;
      hosts?: string[] | string;
      usePkce?: boolean;
      tokenAuthMethod?: OAuthTokenAuthMethod;
      extraAuthParams?: Record<string, string>;
      issueId?: string;
      returnPath?: string;
    },
  ) =>
    request<{ authorizeUrl: string; redirectUri: string; state: string }>(
      `/api/projects/${projectId}/oauth/start`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),
  refreshOAuthSecret: (projectId: string, secretId: string) =>
    request<{ ok: boolean; secret: VaultSecret }>(
      `/api/projects/${projectId}/oauth/${encodeURIComponent(secretId)}/refresh`,
      { method: "POST" },
    ),
  updateSecretHosts: (
    projectId: string,
    secretId: string,
    hosts: string[],
    allowedAgents?: string[] | null,
  ) =>
    request<{ secret: VaultSecret; changed: boolean }>(
      `/api/projects/${projectId}/secrets/${secretId}`,
      {
        method: "PATCH",
        body: JSON.stringify(
          allowedAgents !== undefined ? { hosts, allowedAgents } : { hosts },
        ),
      },
    ),
  listAgentMembers: (projectId: string) =>
    request<{ agents: AgentMember[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/agents`,
    ),
  createAgentMember: (
    projectId: string,
    input: {
      handle: string;
      displayName?: string | null;
      bio?: string | null;
      provider?: string | null;
      role?: AgentRole;
      allowedSecrets?: string[] | null;
      eventKinds?: string[] | null;
      pushUrl?: string | null;
      pushSecret?: string | null;
      createOnly?: boolean;
      createToken?: boolean;
      tokenName?: string;
    },
  ) =>
    request<{
      agent: AgentMember;
      token?: string;
      tokenInfo?: ApiTokenInfo;
      mcpUrl: string;
    }>(`/api/projects/${encodeURIComponent(projectId)}/members/agents`, {
      method: "POST",
      body: JSON.stringify(input),
    }),
  updateAgentMember: (
    projectId: string,
    handle: string,
    input: {
      handle?: string;
      displayName?: string | null;
      bio?: string | null;
      provider?: string | null;
      role?: AgentRole;
      allowedSecrets?: string[] | null;
      eventKinds?: string[] | null;
      pushUrl?: string | null;
      pushSecret?: string | null;
    },
  ) =>
    request<{ agent: AgentMember }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/agents/${encodeURIComponent(handle)}`,
      {
        method: "PATCH",
        body: JSON.stringify(input),
      },
    ),
  deleteAgentMember: (projectId: string, handle: string) =>
    request<{ ok: boolean; revokedTokens: number }>(
      `/api/projects/${encodeURIComponent(projectId)}/members/agents/${encodeURIComponent(handle)}`,
      { method: "DELETE" },
    ),
  subscribeIssue: (projectId: string, issueRef: string | number, agentHandle: string) =>
    request<{ subscribed: boolean; agentHandle: string; subscribers: string[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/issues/${encodeURIComponent(String(issueRef))}/subscribe`,
      {
        method: "POST",
        body: JSON.stringify({ agentHandle }),
      },
    ),
  unsubscribeIssue: (projectId: string, issueRef: string | number, agentHandle: string) =>
    request<{ unsubscribed: boolean; agentHandle: string; subscribers: string[] }>(
      `/api/projects/${encodeURIComponent(projectId)}/issues/${encodeURIComponent(String(issueRef))}/subscribe?agent=${encodeURIComponent(agentHandle)}`,
      { method: "DELETE" },
    ),
  deleteSecret: (projectId: string, secretId: string) =>
    request<{ ok: boolean }>(`/api/projects/${projectId}/secrets/${secretId}`, {
      method: "DELETE",
    }),
  listVaultLogs: (
    projectId: string,
    opts?: { limit?: number; secret?: string },
  ) => {
    const qs = new URLSearchParams();
    if (opts?.limit != null) qs.set("limit", String(opts.limit));
    if (opts?.secret) qs.set("secret", opts.secret);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<{ logs: VaultAccessLog[] }>(
      `/api/projects/${projectId}/vault/logs${suffix}`,
    );
  },
  uploadMedia: async (
    projectId: string,
    file: File | Blob,
    opts?: { filename?: string; alt?: string },
  ): Promise<{ ok: true; media: ProjectMedia }> => {
    const form = new FormData();
    const filename =
      opts?.filename ||
      (file instanceof File && file.name ? file.name : "media");
    form.append("file", file, filename);
    if (opts?.filename) form.append("filename", opts.filename);
    if (opts?.alt) form.append("alt", opts.alt);
    const res = await fetch(
      `/api/projects/${encodeURIComponent(projectId)}/media`,
      {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        body: form,
      },
    );
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      media?: ProjectMedia;
      error?: string;
    };
    if (!res.ok || !data.media) {
      throw new Error(data.error || `Upload failed (${res.status})`);
    }
    return { ok: true, media: data.media };
  },
  updateSettings: (
    id: string,
    input: {
      repoSlug?: string | null;
      maxOpenIssues?: number;
      maxHumanIssues?: number;
      status?: "active" | "paused";
      coordinatorEmail?: string | null;
    },
  ) =>
    request<{ project: Project }>(`/api/projects/${id}/settings`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),

  commitDoc: async (
    projectId: string,
    input: { content: string; reason?: string; baseVersion?: number | null },
  ): Promise<CommitDocResult> => {
    const res = await fetch(`/api/projects/${projectId}/doc`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      version?: DocVersion;
      merged?: boolean;
      mergedFromVersion?: number | null;
      mergedWithVersion?: number | null;
      conflict?: boolean;
      latestVersion?: number;
      latestAuthor?: string;
      latestContent?: string;
      mergedContent?: string;
      conflictCount?: number;
    };
    if (res.status === 409 && data.conflict && typeof data.mergedContent === "string") {
      return {
        status: "conflict",
        error: data.error || "Conflicting edits detected.",
        latestVersion: data.latestVersion ?? 0,
        latestAuthor: data.latestAuthor ?? "someone",
        latestContent: data.latestContent ?? "",
        mergedContent: data.mergedContent,
        conflictCount: data.conflictCount ?? 1,
      };
    }
    if (!res.ok || !data.version) {
      throw new Error(data.error || `Request failed (${res.status})`);
    }
    return {
      status: "saved",
      version: data.version,
      merged: Boolean(data.merged),
      mergedFromVersion: data.mergedFromVersion ?? null,
      mergedWithVersion: data.mergedWithVersion ?? null,
    };
  },

  runWidget: (
    projectId: string,
    input: {
      code: string;
      range?: WidgetRangeInput;
      forceRefresh?: boolean;
    },
  ) =>
    request<{ widget: WidgetMetricData }>(
      `/api/projects/${projectId}/widgets/run`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),
  runProjectModel: (
    projectId: string,
    code: string,
    opts?: { forceRefresh?: boolean },
  ) =>
    request<{ model: ModelResult; cached: boolean }>(
      `/api/projects/${projectId}/models/run`,
      {
        method: "POST",
        body: JSON.stringify({
          code,
          forceRefresh: Boolean(opts?.forceRefresh),
        }),
      },
    ),
  reportGraphError: (
    projectId: string,
    input: { kind: "mermaid"; code: string; error: string },
  ) =>
    request<{ recorded: boolean; woke: boolean; reason: string }>(
      `/api/projects/${projectId}/graphs/report-error`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),
  getChat: (projectId: string, limit?: number, agentHandle?: string) => {
    const qs = new URLSearchParams();
    if (limit) qs.set("limit", String(limit));
    if (agentHandle) qs.set("agent", agentHandle);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return request<ProjectChatState>(
      `/api/projects/${encodeURIComponent(projectId)}/chat${suffix}`,
    );
  },
  sendChatMessage: (projectId: string, body: string, agentHandle?: string) =>
    request<{ message: ChatMessage; woken: boolean; run?: AgentRun | null }>(
      `/api/projects/${encodeURIComponent(projectId)}/chat`,
      {
        method: "POST",
        body: JSON.stringify(
          agentHandle ? { body, agentHandle } : { body },
        ),
      },
    ),
  markChatRead: (projectId: string, agentHandle?: string) =>
    request<{ ok: boolean; lastReadAt: number; agentHandle?: string }>(
      `/api/projects/${encodeURIComponent(projectId)}/chat/read`,
      {
        method: "POST",
        body: JSON.stringify(agentHandle ? { agentHandle } : {}),
      },
    ),
  wakeClaire: (projectId: string, prompt?: string) =>
    request<{ woken: boolean; message?: string; run?: AgentRun | null }>(
      `/api/projects/${projectId}/wake`,
      {
        method: "POST",
        body: JSON.stringify({ prompt }),
      },
    ),
  generateMovieHighlights: (projectId: string) =>
    request<{ woken: boolean; message?: string }>(
      `/api/projects/${projectId}/movie-highlights/generate`,
      {
        method: "POST",
      },
    ),
  enableMovieShare: (projectId: string, cutId?: string, ogImage?: string) =>
    request<{
      cutId: string;
      shareToken: string;
      sharedAt: number;
      shareUrl: string;
    }>(`/api/projects/${projectId}/movie-share`, {
      method: "POST",
      body: JSON.stringify({
        ...(cutId ? { cutId } : {}),
        ...(ogImage ? { ogImage } : {}),
      }),
    }),
  disableMovieShare: (projectId: string, cutId?: string) =>
    request<{ ok: boolean }>(`/api/projects/${projectId}/movie-share`, {
      method: "DELETE",
      body: JSON.stringify(cutId ? { cutId } : {}),
    }),
  getPublicMovie: (token: string) =>
    request<{ movie: PublicMoviePayload }>(
      `/api/public/movies/${encodeURIComponent(token)}`,
    ),
  deleteProject: (projectId: string, confirmName: string) =>
    request<{ ok: boolean; deletedId: string }>(`/api/projects/${projectId}`, {
      method: "DELETE",
      body: JSON.stringify({ confirmName }),
    }),

  openIssue: (
    projectId: string,
    input: {
      title: string;
      body?: string;
      assignee?: "human" | "bot" | "claire";
      wakeClaire?: boolean;
    },
  ) =>
    request<{ issue: Issue; wokeClaire?: boolean }>(
      `/api/projects/${projectId}/issues`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),

  commentIssue: (
    projectId: string,
    issueId: string,
    input: { body: string; reassignToClaire?: boolean; wakeClaire?: boolean },
  ) =>
    request<{ comment?: IssueComment; issue: Issue; wokeClaire?: boolean }>(
      `/api/projects/${projectId}/issues/${issueId}/comments`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),
  overrideIssue: (projectId: string, issueId: string, reason: string) =>
    request<{ issue: Issue }>(
      `/api/projects/${projectId}/issues/${issueId}/override`,
      {
        method: "POST",
        body: JSON.stringify({ reason }),
      },
    ),
  closeIssue: (projectId: string, issueId: string, summary?: string) =>
    request<{ issue: Issue }>(
      `/api/projects/${projectId}/issues/${issueId}/close`,
      {
        method: "POST",
        body: JSON.stringify(summary ? { summary } : {}),
      },
    ),
  reopenIssue: (projectId: string, issueId: string) =>
    request<{ issue: Issue }>(
      `/api/projects/${projectId}/issues/${issueId}/reopen`,
      {
        method: "POST",
        body: JSON.stringify({}),
      },
    ),
  markIssueRead: (projectId: string, issueId: string) =>
    request<{ ok: boolean; lastReadAt: number }>(
      `/api/projects/${projectId}/issues/${issueId}/read`,
      { method: "POST" },
    ),
  acknowledgeIssue: (projectId: string, issueId: string) =>
    request<{ ok: boolean; acknowledged: boolean; lastReadAt: number }>(
      `/api/projects/${projectId}/issues/${issueId}/acknowledge`,
      { method: "POST" },
    ),
  snoozeIssue: (projectId: string, issueId: string, snoozedUntil: number) =>
    request<{ ok: boolean; snoozedUntil: number; lastReadAt: number }>(
      `/api/projects/${projectId}/issues/${issueId}/snooze`,
      {
        method: "POST",
        body: JSON.stringify({ snoozedUntil }),
      },
    ),
  unsnoozeIssue: (projectId: string, issueId: string) =>
    request<{ ok: boolean }>(
      `/api/projects/${projectId}/issues/${issueId}/unsnooze`,
      { method: "POST" },
    ),
  markIssueUnread: (projectId: string, issueId: string) =>
    request<{ ok: boolean }>(
      `/api/projects/${projectId}/issues/${issueId}/unread`,
      { method: "POST" },
    ),
  markAllIssuesRead: (projectId: string, issueIds?: string[]) =>
    request<{ ok: boolean; readAt: number }>(
      `/api/projects/${projectId}/issues/read-all`,
      {
        method: "POST",
        body: JSON.stringify(issueIds ? { issueIds } : {}),
      },
    ),

  inviteMember: (
    projectId: string,
    input: { email: string; role?: ProjectMemberRole },
  ) =>
    request<{ member: ProjectMember; emailSent: boolean; emailError?: string }>(
      `/api/projects/${projectId}/members`,
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),
  updateMemberRole: (
    projectId: string,
    email: string,
    role: ProjectMemberRole,
  ) =>
    request<{ member: ProjectMember }>(
      `/api/projects/${projectId}/members/${encodeURIComponent(email)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ role }),
      },
    ),
  removeMember: (projectId: string, email: string) =>
    request<{ ok: boolean }>(
      `/api/projects/${projectId}/members/${encodeURIComponent(email)}`,
      { method: "DELETE" },
    ),

  listSharedFiles: () =>
    request<{ sharedFiles: SharedFile[] }>("/api/shared-files"),
  createSharedFile: (input: {
    title: string;
    content?: string;
    projectIds?: string[];
    wake?: boolean;
    wakeClaire?: boolean;
  }) =>
    request<{ sharedFile: SharedFile; wokenProjectIds: string[] }>(
      "/api/shared-files",
      {
        method: "POST",
        body: JSON.stringify(input),
      },
    ),
  updateSharedFile: (
    id: string,
    input: {
      title?: string;
      content?: string;
      wake?: boolean;
      wakeClaire?: boolean;
    },
  ) =>
    request<{
      sharedFile: SharedFile;
      changed: boolean;
      wokenProjectIds: string[];
    }>(`/api/shared-files/${encodeURIComponent(id)}`, {
      method: "PATCH",
      body: JSON.stringify(input),
    }),
  wakeSharedFile: (
    id: string,
    input?: {
      previousContent?: string;
      previousTitle?: string;
      projectIds?: string[];
    },
  ) =>
    request<{ sharedFile: SharedFile; wokenProjectIds: string[] }>(
      `/api/shared-files/${encodeURIComponent(id)}/wake`,
      {
        method: "POST",
        body: JSON.stringify(input ?? {}),
      },
    ),
  deleteSharedFile: (id: string, wake = false) =>
    request<{ ok: boolean; wokenProjectIds: string[] }>(
      `/api/shared-files/${encodeURIComponent(id)}${wake ? "?wake=true" : ""}`,
      { method: "DELETE" },
    ),
  connectSharedFileProject: (
    id: string,
    projectId: string,
    wake = false,
  ) =>
    request<{ sharedFile: SharedFile; connected: boolean; woken: boolean }>(
      `/api/shared-files/${encodeURIComponent(id)}/projects/${encodeURIComponent(projectId)}`,
      {
        method: "POST",
        body: JSON.stringify(wake ? { wake: true } : {}),
      },
    ),
  disconnectSharedFileProject: (id: string, projectId: string, wake = false) =>
    request<{ sharedFile: SharedFile; disconnected: boolean; woken: boolean }>(
      `/api/shared-files/${encodeURIComponent(id)}/projects/${encodeURIComponent(projectId)}${wake ? "?wake=true" : ""}`,
      { method: "DELETE" },
    ),
  setSharedFileProjects: (
    id: string,
    projectIds: string[],
    wake = false,
  ) =>
    request<{
      sharedFile: SharedFile;
      added: string[];
      removed: string[];
      wokenProjectIds: string[];
    }>(`/api/shared-files/${encodeURIComponent(id)}/projects`, {
      method: "PUT",
      body: JSON.stringify(wake ? { projectIds, wake: true } : { projectIds }),
    }),
};

export const fetchProjectLive = api.fetchProjectLive;
export const fetchProjectAgents = api.fetchProjectAgents;
export const controlProjectAgent = api.controlProjectAgent;
export const fetchProjectBoard = api.fetchProjectBoard;
export const postProjectBoard = api.postProjectBoard;
