import pkg from "../../package.json";
import type { Project } from "../../src/types";
import { getVaultKey } from "../types";
import {
  ackEventClaim,
  checkAgentVaultSecretAccess,
  claimAgentEvents,
  heartbeatEventClaim,
  listIssueSubscribedAgents,
  listProjectAgentMembers,
  releaseEventClaim,
  sanitizeAgentMemberHandle,
  subscribeAgentToIssue,
  unsubscribeAgentFromIssue,
} from "./agentMembers";
import {
  handleAgentAction,
  type AppContext,
  type ControlPlaneDeps,
  type DeclareApp,
} from "./agentApi";
import {
  createProjectSchedule,
  createProjectWebhook,
  deleteProjectSchedule,
  deleteProjectWebhook,
  listProjectSchedules,
  listProjectWebhooks,
  resolveApiToken,
} from "./controlPlane";
import { normalizeEmail } from "./auth";
import {
  extractReferencedSecretNames,
  resolveVaultSecretsWithOAuthRefresh,
} from "./oauth";
import { resolveBaseUrl } from "./orchestrator";
import {
  listProjectSharedFiles,
  updateAndNotifySharedFile,
} from "./sharedFiles";

export const DEFAULT_DECLARE_PUBLIC_URL = "https://declare.uriv.me";

const formatMcpPublicHost = (url: string): string => {
  try {
    return new URL(url).host;
  } catch {
    return new URL(DEFAULT_DECLARE_PUBLIC_URL).host;
  }
};
import {
  appendVaultAccessLog,
  getIssueByNumber,
  getProjectById,
  getProjectMemberRole,
} from "./store";
import { sanitizeOptionalIssueNumber } from "./swarm";
import {
  buildVaultRedactionPatterns,
  executeVaultProxyRequest,
  scrubVaultBytes,
} from "./vaultProxy";

const MCP_PROTOCOL_VERSION = "2025-03-26";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const MCP_TOOLS: McpToolDef[] = [
  {
    name: "get_state",
    description:
      "Read compact project state: living Goals/Constraints/Strategy summary, open issues, human & agent members (with bios), pending private chats for this agent, active locks, webhooks, schedules, metrics, anomalies, and usage.",
    inputSchema: {
      type: "object",
      properties: {
        includeDocument: { type: "boolean", description: "Include document summary/body (default true)." },
        includeFullDocument: { type: "boolean", description: "Include full raw Markdown including widget code." },
        eventsLimit: { type: "integer", description: "Number of recent ledger events to include (0-50, default 12)." },
      },
    },
  },
  {
    name: "claim_events",
    description:
      "Atomically claim pending subscription events across direct (addressed/subscribed), claimable (up-for-grabs pool), and broadcast modes with a TTL lease. Serialized to 1 active claim per agent by default (returns busy: true if already working).",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "Max events to claim in one batch (1-100, default 25)." },
        leaseSeconds: { type: "integer", description: "Lease duration in seconds (30-3600, default 300)." },
        allowConcurrent: { type: "boolean", description: "Allow claiming even if this agent already has an active lease (default false)." },
        eventKinds: {
          type: "array",
          items: { type: "string" },
          description: "Optional override list of event kind patterns (e.g. ['chat.message', 'issue.*']).",
        },
      },
    },
  },
  {
    name: "heartbeat_claim",
    description:
      "Renew an active event claim lease and optionally update your live 'Happening now' activity line (and active issue number) shown to users.",
    inputSchema: {
      type: "object",
      required: ["claimId"],
      properties: {
        claimId: { type: "string", description: "Active claim ID returned by claim_events." },
        leaseSeconds: { type: "integer", description: "New lease duration in seconds (30-3600, default 300)." },
        activityText: { type: "string", description: "Short plain-English status line shown in Happening now." },
        issueNumber: { type: "integer", description: "Optional issue number currently being worked on." },
      },
    },
  },
  {
    name: "ack_claim",
    description: "Acknowledge a completed event claim so its events are marked processed and the agent returns to idle.",
    inputSchema: {
      type: "object",
      required: ["claimId"],
      properties: {
        claimId: { type: "string", description: "Active claim ID returned by claim_events." },
      },
    },
  },
  {
    name: "release_claim",
    description: "Release an active event claim immediately so it can be retried by another worker or turn.",
    inputSchema: {
      type: "object",
      required: ["claimId"],
      properties: {
        claimId: { type: "string", description: "Active claim ID returned by claim_events." },
      },
    },
  },
  {
    name: "read_doc",
    description:
      "Read the full raw living Markdown document (Dashboard page 1 + Knowledge sub-pages separated by ---), including version number and widget code.",
    inputSchema: {
      type: "object",
      properties: {
        version: { type: "integer", description: "Optional specific doc version number to read." },
      },
    },
  },
  {
    name: "update_doc",
    description:
      "Update the project's living Markdown document (Dashboard & Knowledge Base) with automatic 3-way merge protection via baseVersion.",
    inputSchema: {
      type: "object",
      required: ["markdown", "baseVersion", "summary"],
      properties: {
        markdown: { type: "string", description: "Full updated Markdown document." },
        baseVersion: { type: "integer", description: "Version number you read before editing." },
        summary: { type: "string", description: "Short commit message describing the update." },
        reason: { type: "string", description: "Why this update was made." },
      },
    },
  },
  {
    name: "update_shared_file",
    description:
      "Update a cross-project shared Markdown file connected to this project (identified by id, slug, or title from get_state.sharedFiles). Quiet by default; pass wake: true to wake other connected active projects with a diff.",
    inputSchema: {
      type: "object",
      required: ["id"],
      properties: {
        id: {
          type: "string",
          description: "Shared file ID (shf_...), slug, or title connected to this project.",
        },
        title: { type: "string", description: "Optional new title." },
        content: { type: "string", description: "Full updated Markdown content." },
        wake: {
          type: "boolean",
          description: "Wake other connected active projects with a diff (default false).",
        },
      },
    },
  },
  {
    name: "read_issue",
    description: "Read full details and comments for a specific issue number.",
    inputSchema: {
      type: "object",
      required: ["issueNumber"],
      properties: {
        issueNumber: { type: "integer", description: "Issue number (e.g. 12)." },
        commentOffset: { type: "integer", description: "Pagination offset for comments." },
        commentLimit: { type: "integer", description: "Max comments to return." },
      },
    },
  },
  {
    name: "open_issue",
    description:
      "Open a new plain-English issue assigned to a human (email or 'human') or another agent member handle (e.g. 'claire', 'muse', 'instinct'), with optional quick-reply actions or inline Vault secret/OAuth requests.",
    inputSchema: {
      type: "object",
      required: ["title", "body"],
      properties: {
        title: { type: "string" },
        body: { type: "string" },
        assignee: {
          type: "string",
          description: "Target member: 'human', a human email, 'bot', or an agent handle like 'muse' / 'instinct' / 'claire'.",
        },
        kind: { type: "string", enum: ["goal_blocker", "rule_violation", "experiment"] },
        parentIssueNumber: { type: "integer" },
        tagLabel: { type: "string" },
        tagColor: { type: "string" },
        waitHours: { type: "number" },
        urgent: { type: "boolean" },
        actions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              label: { type: "string" },
              style: { type: "string", enum: ["primary", "default"] },
            },
            required: ["label"],
          },
        },
        vaultRequests: { type: "array", items: { type: "object" } },
      },
    },
  },
  {
    name: "comment_issue",
    description:
      "Post a comment on an issue, optionally reassigning it to a human or agent handle, setting a wait timer, or attaching quick-reply actions / inline Vault requests.",
    inputSchema: {
      type: "object",
      required: ["issueNumber", "body"],
      properties: {
        issueNumber: { type: "integer" },
        body: { type: "string" },
        reassignTo: { type: "string", description: "'human', 'bot', a human email, or an agent handle." },
        waitHours: { type: "number" },
        notifyHuman: { type: "boolean", description: "Zero-action FYI acknowledgement notice (never for action requests)." },
        actions: { type: "array", items: { type: "object" } },
        vaultRequests: { type: "array", items: { type: "object" } },
      },
    },
  },
  {
    name: "reassign_issue",
    description: "Reassign an issue to a human (email or 'human') or an agent member handle (e.g. 'muse', 'instinct', 'claire').",
    inputSchema: {
      type: "object",
      required: ["issueNumber", "reassignTo"],
      properties: {
        issueNumber: { type: "integer" },
        reassignTo: { type: "string", description: "'human', 'bot', a human email, or an agent handle." },
        waitHours: { type: "number" },
      },
    },
  },
  {
    name: "close_issue",
    description: "Close an open issue with a concise plain-English summary.",
    inputSchema: {
      type: "object",
      required: ["issueNumber", "summary"],
      properties: {
        issueNumber: { type: "integer" },
        summary: { type: "string" },
      },
    },
  },
  {
    name: "subscribe_issue",
    description: "Follow an issue thread so this agent receives direct wake-ups on new comments and updates.",
    inputSchema: {
      type: "object",
      required: ["issueNumber"],
      properties: {
        issueNumber: { type: "integer" },
      },
    },
  },
  {
    name: "unsubscribe_issue",
    description: "Stop following an issue thread so this agent no longer receives wake-ups for it.",
    inputSchema: {
      type: "object",
      required: ["issueNumber"],
      properties: {
        issueNumber: { type: "integer" },
      },
    },
  },
  {
    name: "reply_chat",
    description:
      "Reply directly to a human member in this agent's private 1:1 chat thread. Keep Q&A/brainstorming in chat, open a tracked issue via open_issue when the user asks for or approves real project work (and link it in your reply), and never leak one user's private chat remarks into another user's chat or shared issues.",
    inputSchema: {
      type: "object",
      required: ["userEmail", "body"],
      properties: {
        userEmail: { type: "string", description: "Recipient project member's email." },
        body: { type: "string", description: "Plain-English reply body." },
      },
    },
  },
  {
    name: "post_highlight",
    description:
      "Post a crisp tweet-length (<=280 chars) highlight to the project Feed and cross-project Highlights feed, attributed to this agent.",
    inputSchema: {
      type: "object",
      required: ["tldr"],
      properties: {
        tldr: { type: "string", description: "Plain-English summary <= 280 chars." },
        kind: {
          type: "string",
          enum: ["update", "highlight", "lowlight", "fix", "campaign", "thesis", "change", "milestone"],
        },
        badge: { type: "string" },
        issueNumber: { type: "integer" },
        linkUrl: { type: "string" },
        linkLabel: { type: "string" },
        metric: {
          type: "object",
          properties: {
            label: { type: "string" },
            before: { type: "string" },
            after: { type: "string" },
            delta: { type: "string" },
            goodDirection: { type: "string", enum: ["up", "down"] },
          },
          required: ["label", "after"],
        },
      },
    },
  },
  {
    name: "vault_proxy",
    description:
      "Execute a host-allowlisted HTTPS request with server-side {{SECRET_NAME}} substitution and automatic OAuth2 token refresh, strictly scoped to secrets allowed for this agent.",
    inputSchema: {
      type: "object",
      required: ["url"],
      properties: {
        url: { type: "string", description: "Target https:// URL." },
        method: { type: "string", description: "HTTP method (default GET)." },
        headers: { type: "object", additionalProperties: { type: "string" } },
        body: { type: "string" },
      },
    },
  },
  {
    name: "manage_triggers",
    description: "List, create, or delete hosted project webhooks and recurring schedules.",
    inputSchema: {
      type: "object",
      required: ["action"],
      properties: {
        action: {
          type: "string",
          enum: [
            "list_webhooks",
            "create_webhook",
            "delete_webhook",
            "list_schedules",
            "create_schedule",
            "delete_schedule",
          ],
        },
        id: { type: "string", description: "Webhook or schedule ID (for delete)." },
        name: { type: "string", description: "Webhook or schedule name." },
        prompt: { type: "string", description: "Prompt for schedule." },
        intervalMinutes: { type: "integer", description: "Schedule interval in minutes (>= 5)." },
        filterCode: { type: "string", description: "Optional Safescript filter for webhook." },
        decisionPrompt: { type: "string", description: "Optional LLM decision gate prompt for webhook." },
        decisionThreshold: { type: "number", description: "Optional decision threshold (0-1)." },
        secretName: { type: "string", description: "Optional Vault HMAC secret name for webhook." },
        signatureHeader: { type: "string", description: "Optional HMAC signature header name." },
      },
    },
  },
];

const jsonRpcResult = (id: string | number | null, result: unknown) => ({
  jsonrpc: "2.0",
  id,
  result,
});

const jsonRpcError = (
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
) => ({
  jsonrpc: "2.0",
  id,
  error: { code, message, ...(data !== undefined ? { data } : {}) },
});

const parseJsonResponse = async (res: Response): Promise<{ ok: boolean; status: number; data: unknown }> => {
  const text = await res.text();
  let data: unknown = text;
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    // keep raw text
  }
  return { ok: res.ok, status: res.status, data };
};

const mcpToolResult = (data: unknown, isError = false) => ({
  content: [
    {
      type: "text",
      text: typeof data === "string" ? data : JSON.stringify(data, null, 2),
    },
  ],
  ...(isError ? { isError: true } : {}),
});

const executeMcpTool = async (
  c: AppContext,
  deps: ControlPlaneDeps,
  project: Project,
  agentHandle: string,
  name: string,
  args: Record<string, unknown>,
): Promise<{ content: Array<{ type: string; text: string }>; isError?: boolean }> => {
  if (name === "claim_events") {
    const result = await claimAgentEvents(c.env.DB, {
      projectId: project.id,
      agentHandle,
      limit: args.limit != null ? Number(args.limit) : undefined,
      leaseSeconds: args.leaseSeconds != null ? Number(args.leaseSeconds) : undefined,
      allowConcurrent: Boolean(args.allowConcurrent),
      eventKinds: Array.isArray(args.eventKinds)
        ? args.eventKinds.map((v) => String(v))
        : undefined,
    });
    return mcpToolResult(result);
  }

  if (name === "heartbeat_claim") {
    const claimId = String(args.claimId ?? "").trim();
    if (!claimId) return mcpToolResult({ error: "claimId is required" }, true);
    const claim = await heartbeatEventClaim(c.env.DB, {
      projectId: project.id,
      agentHandle,
      claimId,
      leaseSeconds: args.leaseSeconds != null ? Number(args.leaseSeconds) : undefined,
      activityText:
        args.activityText !== undefined ? String(args.activityText ?? "") : undefined,
      issueNumber:
        args.issueNumber !== undefined
          ? sanitizeOptionalIssueNumber(args.issueNumber)
          : undefined,
    });
    if (!claim) return mcpToolResult({ error: "Active claim not found" }, true);
    return mcpToolResult({ claim });
  }

  if (name === "ack_claim") {
    const claimId = String(args.claimId ?? "").trim();
    if (!claimId) return mcpToolResult({ error: "claimId is required" }, true);
    const acked = await ackEventClaim(c.env.DB, {
      projectId: project.id,
      agentHandle,
      claimId,
    });
    if (!acked) return mcpToolResult({ error: "Claim not found" }, true);
    return mcpToolResult({ ok: true, claim: acked.claim, hasMore: acked.hasMore });
  }

  if (name === "subscribe_issue" || name === "unsubscribe_issue") {
    const num = sanitizeOptionalIssueNumber(args.issueNumber);
    if (!num) return mcpToolResult({ error: "Valid issueNumber is required" }, true);
    const issue = await getIssueByNumber(c.env.DB, project.id, num);
    if (!issue) return mcpToolResult({ error: `Issue #${num} not found` }, true);
    if (name === "subscribe_issue") {
      await subscribeAgentToIssue(c.env.DB, project.id, issue.id, agentHandle);
    } else {
      await unsubscribeAgentFromIssue(c.env.DB, project.id, issue.id, agentHandle);
    }
    const subscribers = await listIssueSubscribedAgents(c.env.DB, project.id, issue.id);
    return mcpToolResult({ ok: true, issueNumber: issue.number, subscribers });
  }

  if (name === "release_claim") {
    const claimId = String(args.claimId ?? "").trim();
    if (!claimId) return mcpToolResult({ error: "claimId is required" }, true);
    const claim = await releaseEventClaim(c.env.DB, {
      projectId: project.id,
      agentHandle,
      claimId,
    });
    if (!claim) return mcpToolResult({ error: "Active claim not found" }, true);
    return mcpToolResult({ ok: true, claim });
  }

  if (name === "update_shared_file") {
    if (project.status === "killed") {
      return mcpToolResult(
        { error: "Cannot edit shared files from a killed project" },
        true,
      );
    }
    const rawRef = String(args.id ?? "").trim();
    if (!rawRef) {
      return mcpToolResult({ error: "id is required" }, true);
    }
    const title = typeof args.title === "string" ? args.title : undefined;
    const content = typeof args.content === "string" ? args.content : undefined;
    if (title === undefined && content === undefined) {
      return mcpToolResult(
        { error: "Provide at least title or content" },
        true,
      );
    }
    const connectedFiles = await listProjectSharedFiles(c.env.DB, project.id);
    const lower = rawRef.toLowerCase();
    const match =
      connectedFiles.find(
        (f) => f.id === rawRef || f.slug.toLowerCase() === lower,
      ) ??
      connectedFiles.find((f) => f.title.trim().toLowerCase() === lower);
    if (!match) {
      return mcpToolResult({ error: "Shared file not found" }, true);
    }
    const result = await updateAndNotifySharedFile(c.env, {
      id: match.id,
      title,
      content,
      actor: agentHandle,
      wake: Boolean(args.wake),
      skipWakeProjectId: project.id,
    });
    return mcpToolResult({
      sharedFile: result.file,
      changed: result.changed,
      wokenProjectIds: result.wokenProjectIds,
    });
  }

  if (name === "vault_proxy") {
    if (project.status !== "active") {
      return mcpToolResult(
        { error: `Cannot proxy Vault requests while project is ${project.status}` },
        true,
      );
    }
    const url = String(args.url ?? "").trim();
    if (!url) return mcpToolResult({ error: "url is required" }, true);
    const method = typeof args.method === "string" ? args.method : "GET";
    const headers =
      args.headers && typeof args.headers === "object" && !Array.isArray(args.headers)
        ? (args.headers as Record<string, string>)
        : undefined;
    const body = typeof args.body === "string" ? args.body : null;
    const proxyReq = { url, method, headers, body };
    let targetHost: string | null = null;
    try {
      targetHost = new URL(url).hostname || null;
    } catch {
      targetHost = null;
    }
    const referencedNames = extractReferencedSecretNames(proxyReq);
    const secretScope = await checkAgentVaultSecretAccess(
      c.env.DB,
      project.id,
      agentHandle,
      referencedNames,
    );
    if (!secretScope.ok) {
      await appendVaultAccessLog(c.env.DB, {
        projectId: project.id,
        actor: agentHandle,
        action: "vault.proxy_blocked",
        method,
        host: targetHost,
        path: null,
        status: 403,
        secretsUsed: secretScope.disallowedSecrets,
        errorCode: "vault_secret_not_allowed",
        summary: `Agent "${agentHandle}" blocked from Vault secret(s): ${secretScope.disallowedSecrets.join(", ")}`,
        metadata: {
          method,
          host: targetHost,
          disallowedSecrets: secretScope.disallowedSecrets,
          code: "vault_secret_not_allowed",
        },
      });
      return mcpToolResult(
        {
          error: `Agent "${agentHandle}" is not allowed to access Vault secret(s): ${secretScope.disallowedSecrets.join(", ")}`,
          code: "vault_secret_not_allowed",
          disallowedSecrets: secretScope.disallowedSecrets,
        },
        true,
      );
    }
    const resolvedSecrets = await resolveVaultSecretsWithOAuthRefresh({
      db: c.env.DB,
      masterSecret: getVaultKey(c.env),
      projectId: project.id,
      referencedNames,
      targetHost,
    });
    if (!resolvedSecrets.ok) {
      return mcpToolResult({ error: resolvedSecrets.error }, true);
    }
    const proxyRes = await executeVaultProxyRequest({
      request: proxyReq,
      vaultSecrets: resolvedSecrets.vaultSecrets,
    });
    if (!proxyRes.ok) {
      await appendVaultAccessLog(c.env.DB, {
        projectId: project.id,
        actor: agentHandle,
        action: "vault.proxy_blocked",
        method: proxyRes.method ?? method,
        host: proxyRes.host ?? targetHost,
        path: proxyRes.path ?? null,
        status: proxyRes.status,
        secretsUsed: proxyRes.secretName ? [proxyRes.secretName] : [],
        errorCode: proxyRes.code,
        summary: proxyRes.error,
      });
      return mcpToolResult({ error: proxyRes.error, code: proxyRes.code }, true);
    }
    const extraPatterns =
      resolvedSecrets.extraRedactionValues.length > 0
        ? buildVaultRedactionPatterns(
            resolvedSecrets.extraRedactionValues.map((value) => ({ value })),
          )
        : [];
    const contentTypeHeader =
      proxyRes.headers.find(([k]) => k.toLowerCase() === "content-type")?.[1] ??
      null;
    const scrubbedBytes =
      extraPatterns.length > 0
        ? scrubVaultBytes(
            new Uint8Array(proxyRes.body),
            extraPatterns,
            contentTypeHeader,
          )
        : new Uint8Array(proxyRes.body);
    const scrubbedBody = new TextDecoder().decode(scrubbedBytes);
    await appendVaultAccessLog(c.env.DB, {
      projectId: project.id,
      actor: agentHandle,
      action: "vault.proxy",
      method: proxyRes.method,
      host: proxyRes.host,
      path: proxyRes.path,
      status: proxyRes.status,
      secretsUsed: proxyRes.secretsUsed,
      errorCode: null,
      summary: `Proxied ${proxyRes.method} ${proxyRes.host}${proxyRes.path} (${proxyRes.status})`,
    });
    return mcpToolResult({
      status: proxyRes.status,
      headers: proxyRes.headers,
      body: scrubbedBody.slice(0, 40_000),
      ...(scrubbedBody.length > 40_000 ? { truncated: true } : {}),
    });
  }

  if (name === "manage_triggers") {
    const action = String(args.action ?? "").trim();
    if (action === "list_webhooks") {
      const webhooks = await listProjectWebhooks(c.env.DB, project.id);
      return mcpToolResult({ webhooks });
    }
    if (action === "create_webhook") {
      const created = await createProjectWebhook(c.env.DB, {
        projectId: project.id,
        name: String(args.name ?? "Webhook"),
        filterCode: typeof args.filterCode === "string" ? args.filterCode : null,
        decisionPrompt:
          typeof args.decisionPrompt === "string" ? args.decisionPrompt : null,
        decisionThreshold:
          args.decisionThreshold != null ? Number(args.decisionThreshold) : null,
        secretName: typeof args.secretName === "string" ? args.secretName : null,
        signatureHeader:
          typeof args.signatureHeader === "string" ? args.signatureHeader : null,
        createdBy: agentHandle,
      });
      return mcpToolResult(created);
    }
    if (action === "delete_webhook") {
      const id = String(args.id ?? "").trim();
      if (!id) return mcpToolResult({ error: "id is required" }, true);
      const deleted = await deleteProjectWebhook(c.env.DB, project.id, id);
      return mcpToolResult({ ok: deleted }, !deleted);
    }
    if (action === "list_schedules") {
      const schedules = await listProjectSchedules(c.env.DB, project.id);
      return mcpToolResult({ schedules });
    }
    if (action === "create_schedule") {
      const schedule = await createProjectSchedule(c.env.DB, {
        projectId: project.id,
        name: String(args.name ?? "Schedule"),
        prompt: String(args.prompt ?? ""),
        intervalMinutes: Number(args.intervalMinutes ?? 60),
        createdBy: agentHandle,
      });
      return mcpToolResult({ schedule });
    }
    if (action === "delete_schedule") {
      const id = String(args.id ?? "").trim();
      if (!id) return mcpToolResult({ error: "id is required" }, true);
      const deleted = await deleteProjectSchedule(c.env.DB, project.id, id);
      return mcpToolResult({ ok: deleted }, !deleted);
    }
    return mcpToolResult({ error: `Unknown manage_triggers action: ${action}` }, true);
  }

  // Delegate standard control-plane actions directly to handleAgentAction (zero duplicated business logic)
  const actionMap: Record<string, { actionName: string; mapArgs?: (a: Record<string, unknown>) => Record<string, unknown> }> = {
    get_state: { actionName: "read_project_state" },
    read_doc: { actionName: "read_document" },
    update_doc: {
      actionName: "update_document",
      mapArgs: (a) => ({
        content: a.markdown ?? a.content,
        baseVersion: a.baseVersion,
        commitMessage: a.summary ?? a.commitMessage,
        reason: a.reason,
      }),
    },
    read_issue: { actionName: "read_issue" },
    open_issue: { actionName: "open_issue" },
    comment_issue: { actionName: "comment_issue" },
    reassign_issue: { actionName: "reassign_issue" },
    close_issue: { actionName: "close_issue" },
    reply_chat: { actionName: "reply_chat" },
    post_highlight: { actionName: "post_highlight" },
  };

  const mapped = actionMap[name];
  if (!mapped) {
    return mcpToolResult({ error: `Unknown MCP tool: ${name}` }, true);
  }
  const params = mapped.mapArgs ? mapped.mapArgs(args) : args;
  const res = await handleAgentAction(c, deps, project, mapped.actionName, params);
  const parsed = await parseJsonResponse(res);
  return mcpToolResult(parsed.data, !parsed.ok);
};

export const registerMcpRoutes = (
  app: DeclareApp,
  deps: ControlPlaneDeps,
) => {
  app.get("/mcp", (c) =>
    c.json(
      {
        error: "Use POST /mcp with Authorization: Bearer <project_agent_token> for Streamable HTTP MCP JSON-RPC requests.",
        protocolVersion: MCP_PROTOCOL_VERSION,
      },
      405,
    ),
  );

  app.delete("/mcp", (c) => c.body(null, 204));

  app.post("/mcp", async (c) => {
    const authHeader = c.req.header("authorization") ?? "";
    const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
    const rawToken = bearerMatch?.[1]?.trim();
    if (!rawToken) {
      return c.json(
        jsonRpcError(null, -32001, "Missing Authorization: Bearer <agent_token> header."),
        401,
      );
    }

    const resolved = await resolveApiToken(c.env.DB, rawToken);
    if (!resolved) {
      return c.json(
        jsonRpcError(null, -32001, "Invalid or revoked API token."),
        401,
      );
    }
    if (resolved.scope !== "agent") {
      return c.json(
        jsonRpcError(null, -32003, "Human-scoped tokens cannot connect to the agent /mcp endpoint."),
        403,
      );
    }
    if (!resolved.projectId) {
      return c.json(
        jsonRpcError(
          null,
          -32003,
          "MCP requires a project-scoped agent token so each agent connects to exactly one project. Create one via POST /api/projects/:id/members/agents.",
        ),
        403,
      );
    }

    const userEmail = normalizeEmail(resolved.userEmail);
    const agentHandle = resolved.agentHandle
      ? sanitizeAgentMemberHandle(resolved.agentHandle)
      : "claire";

    const project = await getProjectById(c.env.DB, resolved.projectId);
    if (!project) {
      return c.json(jsonRpcError(null, -32004, "Project not found."), 404);
    }
    const role = await getProjectMemberRole(c.env.DB, project, userEmail);
    if (!role) {
      return c.json(jsonRpcError(null, -32003, "Token owner no longer has access to this project."), 403);
    }

    // Bind strict per-project, per-agent context on Hono context for downstream handlers
    c.set("userEmail", userEmail);
    c.set("authType", "token");
    c.set("tokenProjectId", project.id);
    c.set("tokenAgentHandle", agentHandle);
    c.set("tokenScope", "agent");

    let rpc: JsonRpcRequest;
    try {
      const parsed = await c.req.json();
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return c.json(jsonRpcError(null, -32600, "Invalid JSON-RPC request object."), 400);
      }
      rpc = parsed as JsonRpcRequest;
    } catch {
      return c.json(jsonRpcError(null, -32700, "Parse error: invalid JSON body."), 400);
    }

    const id = rpc.id ?? null;
    const method = typeof rpc.method === "string" ? rpc.method : "";
    const params =
      rpc.params && typeof rpc.params === "object" && !Array.isArray(rpc.params)
        ? (rpc.params as Record<string, unknown>)
        : {};

    // Notifications (no id) return 202 Accepted per MCP Streamable HTTP spec
    if (method === "notifications/initialized" || method.startsWith("notifications/")) {
      return c.body(null, 202);
    }

    if (method === "initialize") {
      const agents = await listProjectAgentMembers(c.env.DB, project.id);
      const rosterSummary = agents
        .map((a) => `@${a.handle}${a.bio ? ` (${a.bio})` : ""}`)
        .join(", ");
      const publicOrigin = resolveBaseUrl(
        c.env,
        new URL(c.req.url).origin || DEFAULT_DECLARE_PUBLIC_URL,
      );
      const publicHost = formatMcpPublicHost(publicOrigin);
      const displayAgent = agentHandle === "agy" ? "antigravity" : agentHandle;
      return c.json(
        jsonRpcResult(id, {
          protocolVersion: MCP_PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: "declare",
            version: pkg.version,
          },
          instructions: `You are connected to declare project "${project.name}" (${project.id}) as agent @${agentHandle}. All tools are strictly scoped to this project and identity. Use claim_events to receive work, heartbeat_claim while running to update Happening now, and ack_claim when done. When posting externally using a user's token, sign as "- ${displayAgent} via ${publicHost} on behalf of the user".${rosterSummary ? ` Project agents: ${rosterSummary}.` : ""}`,
        }),
      );
    }

    if (method === "ping") {
      return c.json(jsonRpcResult(id, {}));
    }

    if (method === "tools/list") {
      return c.json(jsonRpcResult(id, { tools: MCP_TOOLS }));
    }

    if (method === "tools/call") {
      const toolName = typeof params.name === "string" ? params.name.trim() : "";
      const toolArgs =
        params.arguments &&
        typeof params.arguments === "object" &&
        !Array.isArray(params.arguments)
          ? (params.arguments as Record<string, unknown>)
          : {};
      if (!toolName) {
        return c.json(jsonRpcError(id, -32602, "tools/call requires params.name"), 400);
      }
      try {
        const result = await executeMcpTool(
          c,
          deps,
          project,
          agentHandle,
          toolName,
          toolArgs,
        );
        return c.json(jsonRpcResult(id, result));
      } catch (err) {
        return c.json(
          jsonRpcResult(
            id,
            mcpToolResult(
              { error: err instanceof Error ? err.message : String(err) },
              true,
            ),
          ),
        );
      }
    }

    return c.json(jsonRpcError(id, -32601, `Method not found: ${method}`), 404);
  });
};
