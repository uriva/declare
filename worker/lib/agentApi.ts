import type { Context, Hono } from "hono";
import type {
  AgentControlAction,
  AgentErrorKind,
  AgentRole,
  AgentState,
  AgentWakeMode,
  AgentWorkspaceMode,
  ApiTokenScope,
  AssigneeType,
  IssueKind,
  Project,
  ProjectMemberRole,
} from "../../src/types";
import {
  normalizeAgentMarkdown,
  normalizeEscapedNewlines,
} from "../../src/lib/markdownNormalize";
import { sanitizeHighlightInput } from "../../src/lib/highlightsFeed";
import {
  findShellMangledFields,
  formatShellMangledError,
} from "../../src/lib/shellExpansionGuard";
import { sanitizeIssueVaultRequests } from "../../src/lib/vaultRequests";
import { extractDocumentWidgetCodes } from "../../src/lib/widgetSpec";
import type { Env } from "../types";
import { getVaultKey } from "../types";
import { captureServerEvent, getSafeExecutionCtx } from "./analytics";
import {
  ackEventClaim,
  checkAgentVaultSecretAccess,
  claimAgentEvents,
  deleteProjectAgentMember,
  dispatchAgentPushPings,
  getProjectAgentMember,
  heartbeatEventClaim,
  listIssueSubscribedAgents,
  listProjectAgentMembers,
  releaseEventClaim,
  sanitizeAgentMemberHandle,
  subscribeAgentToIssue,
  unsubscribeAgentFromIssue,
  upsertProjectAgentMember,
} from "./agentMembers";
import {
  ackProjectWakeEvents,
  acquireProjectLock,
  checkExternalWakeStorm,
  claimProjectWatcher,
  createApiToken,
  createProjectSchedule,
  createProjectWebhook,
  deleteProjectSchedule,
  deleteProjectWebhook,
  enqueueWakeEvent,
  executeWebhookSafescriptFilter,
  findProjectWebhookByToken,
  getLatestWakeEventId,
  getProjectAgentState,
  heartbeatProjectWatcher,
  listActiveProjectLocks,
  listApiTokens,
  listConnectedAgentWatchers,
  listProjectSchedules,
  listProjectWebhooks,
  listRecentWakeEvents,
  listWakeEventsAfter,
  recordWebhookTrigger,
  releaseProjectLock,
  releaseProjectWatcher,
  renewProjectLock,
  revokeApiToken,
  sanitizeAgentName,
  sanitizeApiTokenScope,
  sanitizeInjectedEventInput,
  updateProjectWebhook,
  verifyWebhookHmacSha256,
} from "./controlPlane";
import {
  appendUserChatMessage,
  listProjectChatThreads,
  listUserChatMessages,
  normalizeChatEmail,
} from "./chat";
import { mergeThreeWay } from "./diff";
import { notifyUrgentIssueEmail } from "./email";
import { markClaireStartingIfWatched, resolveBaseUrl } from "./orchestrator";
import { notifyUserChatReplyPush } from "./webPush";
import {
  buildCompactProjectState,
  buildDocumentReadResult,
  buildIssueDetailResult,
  compactIssueMutationReceipt,
  resolveLatestProposedDocEdit,
} from "./projectState";
import { listProjectSharedFiles } from "./sharedFiles";
import {
  addIssueComment,
  appendEvent,
  appendVaultAccessLog,
  autoSnapshotExperimentBaseline,
  buildMovieMaterialDigest,
  closeIssueByAgent,
  commitDocVersion,
  createProjectHighlight,
  finishAgentRun,
  finishAllRunningAgentRuns,
  getDocVersionByNumber,
  getDocVersions,
  getIssueById,
  getIssueByNumber,
  getIssuesWithComments,
  getLatestDocVersion,
  getProjectById,
  getProjectMemberRole,
  listDecryptedVaultSecrets,
  listEvents,
  listProjectMembers,
  listVaultAccessLogs,
  listVaultSecrets,
  notifyIssueUser,
  openIssue,
  reassignIssue,
  reconcileWorkerRunsOnFinishCycle,
  recordExperimentVerdict,
  resolveNotificationTargetEmail,
  resolveProjectCoordinatorEmail,
  sanitizeExperimentSpec,
  saveProjectMovieHighlights,
  touchIssueWorkerRun,
  updateClaireRunStep,
} from "./store";
import {
  ackAgentWakeEvents,
  clearWorkingAgentsOnDisconnect,
  controlProjectAgent,
  createProjectAgents,
  getProjectLiveDelta,
  heartbeatProjectAgent,
  listBoardMessages,
  listProjectAgents,
  parkProjectAgent,
  postBoardMessage,
  sanitizeOptionalIssueNumber,
} from "./swarm";
import {
  extractReferencedSecretNames,
  refreshStoredOAuthSecret,
  resolveVaultSecretsWithOAuthRefresh,
  scrubOAuthText,
} from "./oauth";
import {
  getProjectUsageCompact,
  parseUsageTimestamp,
  queryProjectUsage,
  recordProjectUsage,
  recordTurnIssueTouch,
  recordTurnIssueTouchByNumber,
  sanitizeModelName,
  sanitizeTurnId,
} from "./usage";
import { listActiveGraphFailures } from "./graphHealth";
import { listCachedProjectWidgetSummaries } from "./metricHealth";
import { listCachedProjectModelSummaries } from "./models";
import {
  buildVaultRedactionPatterns,
  executeVaultProxyRequest,
  scrubVaultBytes,
  type VaultProxyRequestInput,
} from "./vaultProxy";
import { notifyUserAssignedPush } from "./webPush";
import {
  buildSafescriptRedactionPatterns,
  scrubUnknownDeep,
} from "./safescriptVault";
import {
  evaluateWebhookDecision,
  resolveDecisionConfigFromEnv,
  type WebhookDecisionResult,
} from "./webhookDecision";
import {
  scrubSecretsFromString,
  validateDocumentWidgetsStatic,
} from "./widgets";

export type WorkerVariables = {
  userEmail: string;
  authType?: "session" | "token";
  tokenProjectId?: string | null;
  tokenAgentHandle?: string | null;
  tokenScope?: ApiTokenScope | null;
};

export type AppContext = Context<{ Bindings: Env; Variables: WorkerVariables }>;
export type DeclareApp = Hono<{ Bindings: Env; Variables: WorkerVariables }>;

export interface ControlPlaneDeps {
  getProjectAccess: (
    c: AppContext,
    projectId: string,
  ) => Promise<{ project: Project; role: ProjectMemberRole } | null>;
  runInBackground: (c: AppContext, task: Promise<unknown>) => void;
}

const parseBoolFlag = (raw: unknown): boolean =>
  raw === true ||
  (typeof raw === "string" && raw.trim().toLowerCase() === "true");

const parseOptionalNumber = (raw: unknown): number | undefined => {
  if (raw === undefined || raw === null || raw === "") return undefined;
  const n = Number(raw);
  return Number.isFinite(n) ? n : undefined;
};

const normalizeCanonicalAgentName = (raw: string): string => {
  const sanitized = sanitizeAgentName(raw, "claire");
  const lower = sanitized.toLowerCase();
  if (lower === "coordinator" || lower === "claire") return "claire";
  return sanitized;
};

export const resolveAgentIdentity = (
  c: AppContext,
  params?: Record<string, unknown>,
): string => {
  const boundHandle = c.get("tokenAgentHandle")?.trim();
  if (boundHandle) return normalizeCanonicalAgentName(boundHandle);
  const fromHeader = c.req.header("x-declare-agent")?.trim();
  if (fromHeader) return normalizeCanonicalAgentName(fromHeader);
  const fromParam =
    typeof params?.agentName === "string" && params.agentName.trim()
      ? params.agentName.trim()
      : null;
  if (fromParam) return normalizeCanonicalAgentName(fromParam);
  return "claire";
};

const resolveExplicitAgentRole = (
  c: AppContext,
  params?: Record<string, unknown>,
): string | null => {
  const fromHeader = c.req.header("x-declare-role")?.trim().toLowerCase();
  if (fromHeader) return fromHeader;
  const fromParam =
    typeof params?.agentRole === "string" && params.agentRole.trim()
      ? params.agentRole.trim().toLowerCase()
      : null;
  return fromParam;
};

const resolveTurnContext = (
  c: AppContext,
  params?: Record<string, unknown>,
): { turnId: string | null; model: string | null } => ({
  turnId: sanitizeTurnId(
    c.req.header("x-declare-turn-id") ?? params?.turnId,
  ),
  model: sanitizeModelName(
    c.req.header("x-declare-model") ?? params?.model,
  ),
});

const parseLockIssueNumber = (scope: string | undefined): number | null => {
  if (!scope) return null;
  const match = scope.trim().match(/^issue:#?(\d+)$/i);
  if (!match) return null;
  const num = Number(match[1]);
  return Number.isFinite(num) && num > 0 ? Math.floor(num) : null;
};

const isHumanAuthor = (author: string): boolean => author.includes("@");

const sleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

export const handleAgentAction = async (
  c: AppContext,
  deps: ControlPlaneDeps,
  project: Project,
  actionName: string,
  params: Record<string, unknown>,
) => {
  const agentName = resolveAgentIdentity(c, params);
  const turnCtx = resolveTurnContext(c, params);

  const rejectIfShellMangled = (
    fields: Record<string, string | null | undefined>,
    commandHint?: string,
  ) => {
    if (parseBoolFlag(params.allowSuspiciousFormatting)) return null;
    const matches = findShellMangledFields(fields);
    if (matches.length === 0) return null;
    return c.json(
      {
        ok: false,
        code: "shell_mangled_text",
        error: formatShellMangledError(matches, { commandHint }),
        matches: matches.slice(0, 5),
      },
      400,
    );
  };

  try {
    if (actionName === "read_project_state") {
      const watchers = await listConnectedAgentWatchers(c.env.DB, project.id);
      if (watchers.length > 0) {
        await updateClaireRunStep(
          c.env.DB,
          project.id,
          "Reading document & project state",
          null,
          agentName,
        );
      }
      const parsedEventsLimit =
        params.eventsLimit !== undefined &&
        params.eventsLimit !== null &&
        params.eventsLimit !== ""
          ? Number(params.eventsLimit)
          : NaN;
      const eventsLimit = Number.isFinite(parsedEventsLimit)
        ? Math.max(0, Math.min(50, Math.floor(parsedEventsLimit)))
        : 12;

      const isAgentCaller =
        c.get("authType") === "token" && c.get("tokenScope") !== "human";
      const viewerEmail = normalizeChatEmail(c.get("userEmail") ?? "");

      const [
        versions,
        issues,
        members,
        vaultSecrets,
        events,
        locks,
        webhooks,
        schedules,
        rawWakeEvents,
        usage,
        sharedFiles,
        pendingChats,
        agentMembers,
      ] = await Promise.all([
        getDocVersions(c.env.DB, project.id, 2),
        getIssuesWithComments(c.env.DB, project.id),
        listProjectMembers(c.env.DB, project.id),
        listVaultSecrets(c.env.DB, project.id),
        eventsLimit > 0
          ? listEvents(c.env.DB, project.id, eventsLimit)
          : Promise.resolve([]),
        listActiveProjectLocks(c.env.DB, project.id),
        listProjectWebhooks(c.env.DB, project.id),
        listProjectSchedules(c.env.DB, project.id),
        listRecentWakeEvents(c.env.DB, project.id, 15),
        getProjectUsageCompact(c.env.DB, project.id),
        listProjectSharedFiles(c.env.DB, project.id),
        listProjectChatThreads(c.env.DB, project.id, {
          pendingOnly: true,
          onlyUserEmail: isAgentCaller ? null : viewerEmail || "__none__",
          agentHandle: agentName,
          limitUsers: 10,
          messagesPerUser: 4,
        }),
        listProjectAgentMembers(c.env.DB, project.id),
      ]);

      // Strictly keep private per-user chat wakes out of other users' state snapshots
      const wakeEvents = isAgentCaller
        ? rawWakeEvents
        : rawWakeEvents.filter((w) => {
            if (w.kind !== "chat.message") return true;
            const target = normalizeChatEmail(
              String(w.payload?.userEmail ?? w.actor ?? ""),
            );
            return Boolean(viewerEmail && target === viewerEmail);
          });

      const latest = versions[0] ?? null;
      const previous = versions[1] ?? null;
      const [brokenGraphs, models, widgetMetrics] = await Promise.all([
        listActiveGraphFailures(
          c.env.DB,
          project.id,
          latest?.content ?? null,
        ),
        listCachedProjectModelSummaries(
          c.env.DB,
          project.id,
          latest?.content ?? null,
        ),
        listCachedProjectWidgetSummaries(
          c.env.DB,
          project.id,
          latest?.content ?? null,
        ),
      ]);
      return c.json({
        ...buildCompactProjectState({
          project,
          members,
          vaultSecrets,
          latest,
          previous,
          issues,
          events,
          locks,
          webhooks,
          schedules,
          wakeEvents,
          brokenGraphs,
          models,
          widgetMetrics,
          sharedFiles,
          pendingChats,
          usage,
          options: {
            includeDocument:
              params.includeDocument !== undefined
                ? params.includeDocument !== false &&
                  String(params.includeDocument).toLowerCase() !== "false"
                : true,
            includeFullDocument: parseBoolFlag(params.includeFullDocument),
            commentsPerIssue:
              params.commentsPerIssue !== undefined &&
              params.commentsPerIssue !== null
                ? Number(params.commentsPerIssue)
                : undefined,
            closedIssuesLimit:
              params.closedIssuesLimit !== undefined &&
              params.closedIssuesLimit !== null
                ? Number(params.closedIssuesLimit)
                : undefined,
            eventsLimit,
          },
        }),
        agentMembers: agentMembers.map((a) => ({
          handle: a.handle,
          displayName: a.displayName,
          bio: a.bio,
          provider: a.provider,
          state: a.state,
          allowedSecrets: a.allowedSecrets,
          eventKinds: a.eventKinds,
          activityText: a.activityText,
          issueNumber: a.issueNumber,
        })),
      });
    }

    if (actionName === "read_document") {
      const requestedVersion =
        params.version !== undefined &&
        params.version !== null &&
        params.version !== ""
          ? Number(params.version)
          : null;
      const doc =
        requestedVersion != null &&
        Number.isInteger(requestedVersion) &&
        requestedVersion > 0
          ? await getDocVersionByNumber(c.env.DB, project.id, requestedVersion)
          : await getLatestDocVersion(c.env.DB, project.id);
      if (!doc) {
        return c.json(
          {
            error:
              requestedVersion != null
                ? `Document version v${requestedVersion} not found`
                : "Project has no document versions yet",
          },
          404,
        );
      }
      const result = buildDocumentReadResult(doc, {
        page: params.page ? String(params.page) : undefined,
        offset:
          params.offset !== undefined && params.offset !== null
            ? Number(params.offset)
            : undefined,
        limit:
          params.limit !== undefined && params.limit !== null
            ? Number(params.limit)
            : undefined,
      });
      return c.json(result, "error" in result ? 404 : 200);
    }

    if (actionName === "read_issue") {
      const issueId = params.issueId ? String(params.issueId).trim() : "";
      const rawNum = params.issueNumber;
      const issueNumber =
        rawNum !== undefined && rawNum !== null && rawNum !== ""
          ? Number(String(rawNum).replace(/^#/, "").trim())
          : null;
      if (
        !issueId &&
        (!issueNumber || !Number.isInteger(issueNumber) || issueNumber <= 0)
      ) {
        return c.json(
          { error: "Provide issueId or a positive integer issueNumber" },
          400,
        );
      }
      const [issue, latestDoc] = await Promise.all([
        issueId
          ? getIssueById(c.env.DB, project.id, issueId)
          : getIssueByNumber(c.env.DB, project.id, issueNumber!),
        getLatestDocVersion(c.env.DB, project.id),
      ]);
      if (!issue) {
        return c.json(
          {
            error: issueId
              ? `Issue ${issueId} not found in project ${project.id}`
              : `Issue #${issueNumber} not found in project ${project.id}`,
          },
          404,
        );
      }
      return c.json(
        buildIssueDetailResult(issue, latestDoc?.content ?? null, {
          commentOffset:
            params.commentOffset !== undefined && params.commentOffset !== null
              ? Number(params.commentOffset)
              : undefined,
          commentLimit:
            params.commentLimit !== undefined && params.commentLimit !== null
              ? Number(params.commentLimit)
              : undefined,
          includeProposedDocEdit: parseBoolFlag(params.includeProposedDocEdit),
        }),
      );
    }

    if (actionName === "read_usage") {
      const includeBuckets =
        params.includeBuckets !== undefined
          ? params.includeBuckets !== false &&
            String(params.includeBuckets).toLowerCase() !== "false"
          : undefined;
      const result = await queryProjectUsage(c.env.DB, project.id, {
        hours: parseOptionalNumber(params.hours),
        days: parseOptionalNumber(params.days),
        since:
          typeof params.since === "string" || typeof params.since === "number"
            ? params.since
            : undefined,
        until:
          typeof params.until === "string" || typeof params.until === "number"
            ? params.until
            : undefined,
        model: typeof params.model === "string" ? params.model : undefined,
        harness: typeof params.harness === "string" ? params.harness : undefined,
        turns: parseOptionalNumber(params.turns ?? params.limit),
        includeBuckets,
      });
      return c.json(result);
    }

    if (actionName === "open_issue") {
      const title = String(params.title ?? "");
      const normalizedBody = normalizeAgentMarkdown(String(params.body ?? ""));
      const rejected = rejectIfShellMangled(
        { title, body: normalizedBody },
        "dcl issue open --title '...' --body-file - <<'EOF'",
      );
      if (rejected) return rejected;

      const waitHours =
        params.waitHours !== undefined && params.waitHours !== null
          ? Number(params.waitHours)
          : undefined;
      const urgent = parseBoolFlag(params.urgent);
      const assigneeEmail = params.assigneeEmail
        ? String(params.assigneeEmail)
        : undefined;
      const tagLabel =
        params.tagLabel !== undefined && params.tagLabel !== null
          ? String(params.tagLabel)
          : urgent
            ? "urgent"
            : null;
      const tagColor =
        params.tagColor !== undefined && params.tagColor !== null
          ? String(params.tagColor)
          : urgent
            ? "red"
            : null;
      const sanitizedVaultRequests = sanitizeIssueVaultRequests(
        params.vaultRequests,
      );
      const rawAssigneeParam =
        typeof params.assignee === "string" && params.assignee.trim()
          ? params.assignee.trim()
          : null;
      let assigneeType = String(
        params.assigneeType ?? (sanitizedVaultRequests ? "human" : "bot"),
      ) as AssigneeType;
      let explicitAgentLabel: string | null = params.assigneeLabel
        ? normalizeCanonicalAgentName(String(params.assigneeLabel))
        : null;
      let resolvedAssigneeEmail = assigneeEmail;
      if (rawAssigneeParam && !params.assigneeType) {
        const lowerA = rawAssigneeParam.toLowerCase().replace(/^@+/, "");
        if (lowerA === "human") {
          assigneeType = "human";
        } else if (lowerA.includes("@")) {
          assigneeType = "human";
          resolvedAssigneeEmail = resolvedAssigneeEmail ?? lowerA;
        } else if (lowerA === "bot") {
          assigneeType = "bot";
        } else {
          assigneeType = "bot";
          explicitAgentLabel = normalizeCanonicalAgentName(lowerA);
        }
      }
      const issueKind = String(params.kind ?? "goal_blocker") as IssueKind;
      let experimentSpec = null;
      if (issueKind === "experiment" || params.experiment != null) {
        const sanitizedExp = sanitizeExperimentSpec(params.experiment);
        if (!sanitizedExp.baseline) {
          const latestDoc = await getLatestDocVersion(c.env.DB, project.id);
          const baseline = await autoSnapshotExperimentBaseline(
            c.env.DB,
            project.id,
            latestDoc?.content ?? null,
            sanitizedExp,
            typeof params.baselineWidget === "string" ? params.baselineWidget : null,
          );
          if (baseline) {
            sanitizedExp.baseline = baseline;
          }
        }
        experimentSpec = sanitizedExp;
      }
      let resolvedParentIssueId: string | null = null;
      const rawParentRef =
        params.parentIssueId != null && String(params.parentIssueId).trim() !== ""
          ? String(params.parentIssueId).trim()
          : params.parentIssueNumber != null &&
              String(params.parentIssueNumber).trim() !== ""
            ? String(params.parentIssueNumber).trim()
            : null;
      if (rawParentRef) {
        if (/^#?\d+$/.test(rawParentRef)) {
          const byNum = await getIssueByNumber(
            c.env.DB,
            project.id,
            Number(rawParentRef.replace(/^#/, "")),
          );
          if (!byNum) {
            return c.json(
              {
                error: `Parent issue #${rawParentRef.replace(/^#/, "")} not found`,
              },
              404,
            );
          }
          resolvedParentIssueId = byNum.id;
        } else {
          resolvedParentIssueId = rawParentRef;
        }
      }
      const res = await openIssue(c.env.DB, {
        project,
        actor: agentName,
        title,
        body: normalizedBody,
        kind: issueKind,
        tagLabel,
        tagColor,
        assigneeType,
        assigneeLabel:
          assigneeType === "human"
            ? resolvedAssigneeEmail ??
              (params.assigneeLabel ? String(params.assigneeLabel) : undefined)
            : explicitAgentLabel ?? agentName,
        waitHours: Number.isFinite(waitHours) ? waitHours : undefined,
        docExcerpt: params.docExcerpt
          ? normalizeEscapedNewlines(String(params.docExcerpt))
          : null,
        parentIssueId: resolvedParentIssueId,
        proposedDocEdit: params.proposedDocEdit
          ? normalizeAgentMarkdown(String(params.proposedDocEdit))
          : null,
        actions: params.actions,
        vaultRequests: sanitizedVaultRequests,
        model: turnCtx.model,
        turnId: turnCtx.turnId,
        experiment: experimentSpec,
      });
      await recordTurnIssueTouch(c.env.DB, project.id, turnCtx.turnId, res.issue.id);

      // Wake target agent if assigned to a different agent member (agent-to-agent delegation)
      if (
        res.issue.assigneeType === "bot" &&
        res.issue.assigneeLabel &&
        res.issue.assigneeLabel.toLowerCase() !== agentName.toLowerCase() &&
        res.issue.nextWakeAt == null
      ) {
        const delegatedWake = await enqueueWakeEvent(c.env.DB, {
          projectId: project.id,
          kind: "issue.assigned",
          actor: agentName,
          targetAgent: res.issue.assigneeLabel.toLowerCase(),
          summary: `${agentName} opened #${res.issue.number} for @${res.issue.assigneeLabel}: ${res.issue.title.slice(0, 100)}`,
          causeEventId: res.event.id,
          payload: {
            issueId: res.issue.id,
            issueNumber: res.issue.number,
            issueTitle: res.issue.title,
            assigneeLabel: res.issue.assigneeLabel,
          },
        });
        deps.runInBackground(
          c,
          dispatchAgentPushPings(c.env.DB, delegatedWake).catch(() => {}),
        );
      }

      await updateClaireRunStep(
        c.env.DB,
        project.id,
        `Opened #${res.issue.number}: ${res.issue.title.slice(0, 52)}`,
        null,
        agentName,
      );
      if (
        res.issue.status === "open" &&
        res.issue.assigneeType === "bot" &&
        res.issue.nextWakeAt == null
      ) {
        await touchIssueWorkerRun(c.env.DB, {
          projectId: project.id,
          issueId: res.issue.id,
          issueNumber: res.issue.number,
          currentStep: "Working on issue",
          agentName,
        });
      }
      const notifyReq = (() => {
        if (typeof params.notifyEmail === "string" && params.notifyEmail.trim()) {
          return { shouldNotify: true, explicitEmail: params.notifyEmail.trim() };
        }
        if (typeof params.notify === "string" && params.notify.includes("@")) {
          return { shouldNotify: true, explicitEmail: params.notify.trim() };
        }
        if (parseBoolFlag(params.notify)) {
          return { shouldNotify: true, explicitEmail: undefined };
        }
        return { shouldNotify: false, explicitEmail: undefined };
      })();
      let notifiedEmail: string | null = null;
      if (notifyReq.shouldNotify && res.issue.status === "open") {
        const targetEmail = await resolveNotificationTargetEmail(
          c.env.DB,
          project,
          res.issue.id,
          notifyReq.explicitEmail,
        );
        const alreadyAssignedToTarget =
          res.issue.assigneeType === "human" &&
          res.issue.assigneeLabel.trim().toLowerCase() === targetEmail;
        if (!alreadyAssignedToTarget) {
          await notifyIssueUser(c.env.DB, {
            projectId: project.id,
            issueId: res.issue.id,
            userEmail: targetEmail,
            commentId: null,
            notifiedAt: res.issue.updatedAt,
          });
          notifiedEmail = targetEmail;
        }
      }
      if (res.issue.assigneeType === "human" || urgent || notifiedEmail) {
        deps.runInBackground(
          c,
          notifyUserAssignedPush(c.env, {
            project,
            issue: res.issue,
            reason:
              notifiedEmail && res.issue.assigneeType !== "human"
                ? "notified"
                : "opened",
            urgent,
            toEmail: notifiedEmail ?? assigneeEmail,
          }),
        );
      }
      if (urgent) {
        const baseUrl = resolveBaseUrl(c.env, new URL(c.req.url).origin);
        deps.runInBackground(
          c,
          notifyUrgentIssueEmail(c.env, {
            projectId: project.id,
            issueId: res.issue.id,
            project,
            issue: res.issue,
            reason: "opened",
            baseUrl,
            toEmail: notifiedEmail ?? assigneeEmail,
            causeEventId: res.event.id,
          }),
        );
      }
      return c.json({
        ok: true,
        issue: compactIssueMutationReceipt(res.issue),
        ...(notifiedEmail ? { notifiedEmail } : {}),
        urgentEmailTriggered: urgent,
      });
    }

    if (actionName === "comment_issue") {
      const normalizedBody = normalizeAgentMarkdown(String(params.body ?? ""));
      const rejected = rejectIfShellMangled(
        { body: normalizedBody },
        "dcl issue comment <N> --body-file - <<'EOF'",
      );
      if (rejected) return rejected;

      const issueRef = String(params.issueId ?? params.issueNumber ?? "").trim();
      let resolvedIssueId = issueRef;
      if (/^#?\d+$/.test(issueRef)) {
        const byNum = await getIssueByNumber(
          c.env.DB,
          project.id,
          Number(issueRef.replace(/^#/, "")),
        );
        if (!byNum) return c.json({ error: `Issue #${issueRef} not found` }, 404);
        resolvedIssueId = byNum.id;
      }

      const beforeIssue = await getIssueById(c.env.DB, project.id, resolvedIssueId);
      const waitHours =
        params.waitHours !== undefined && params.waitHours !== null
          ? Number(params.waitHours)
          : undefined;
      const urgent = parseBoolFlag(params.urgent);
      const reassignTo = params.reassignTo
        ? (String(params.reassignTo) as AssigneeType)
        : undefined;
      const reassignEmail = params.assigneeEmail
        ? String(params.assigneeEmail)
        : undefined;
      const res = await addIssueComment(c.env.DB, {
        projectId: project.id,
        issueId: resolvedIssueId,
        author: agentName,
        body: normalizedBody,
        receipt: params.receipt ? String(params.receipt) : null,
        reassignTo,
        reassignLabel:
          reassignTo === "bot"
            ? (params.assigneeLabel
                ? normalizeCanonicalAgentName(String(params.assigneeLabel))
                : agentName)
            : reassignEmail,
        waitHours: Number.isFinite(waitHours) ? waitHours : undefined,
        proposedDocEdit:
          params.proposedDocEdit !== undefined
            ? normalizeAgentMarkdown(String(params.proposedDocEdit))
            : undefined,
        actions: params.actions,
        vaultRequests: params.vaultRequests,
        tagLabel:
          params.tagLabel !== undefined
            ? params.tagLabel === null
              ? null
              : String(params.tagLabel)
            : undefined,
        tagColor:
          params.tagColor !== undefined
            ? params.tagColor === null
              ? null
              : String(params.tagColor)
            : undefined,
        model: turnCtx.model,
        turnId: turnCtx.turnId,
      });
      await recordTurnIssueTouch(c.env.DB, project.id, turnCtx.turnId, res.issue.id);

      // Wake target agent if assigned to a different agent member (agent-to-agent delegation)
      if (
        res.issue.assigneeType === "bot" &&
        res.issue.assigneeLabel &&
        res.issue.assigneeLabel.toLowerCase() !== agentName.toLowerCase() &&
        res.issue.nextWakeAt == null
      ) {
        const delegatedWake = await enqueueWakeEvent(c.env.DB, {
          projectId: project.id,
          kind: "issue.assigned",
          actor: agentName,
          targetAgent: res.issue.assigneeLabel.toLowerCase(),
          summary: `${agentName} opened #${res.issue.number} for @${res.issue.assigneeLabel}: ${res.issue.title.slice(0, 100)}`,
          causeEventId: res.event.id,
          payload: {
            issueId: res.issue.id,
            issueNumber: res.issue.number,
            issueTitle: res.issue.title,
            assigneeLabel: res.issue.assigneeLabel,
          },
        });
        deps.runInBackground(
          c,
          dispatchAgentPushPings(c.env.DB, delegatedWake).catch(() => {}),
        );
      }

      await updateClaireRunStep(
        c.env.DB,
        project.id,
        `Updated #${res.issue.number}`,
        null,
        agentName,
      );
      if (
        res.issue.status === "open" &&
        res.issue.assigneeType === "bot" &&
        res.issue.nextWakeAt == null
      ) {
        await touchIssueWorkerRun(c.env.DB, {
          projectId: project.id,
          issueId: res.issue.id,
          issueNumber: res.issue.number,
          currentStep: "Working on issue",
          agentName,
        });
      } else {
        await finishAgentRun(c.env.DB, {
          projectId: project.id,
          role: "worker",
          issueId: res.issue.id,
          status: "done",
          summary:
            res.issue.assigneeType === "human"
              ? "Handed off to owner"
              : "Scheduled follow-up",
        });
      }

      const notifyReq = (() => {
        if (typeof params.notifyEmail === "string" && params.notifyEmail.trim()) {
          return { shouldNotify: true, explicitEmail: params.notifyEmail.trim() };
        }
        if (typeof params.notify === "string" && params.notify.includes("@")) {
          return { shouldNotify: true, explicitEmail: params.notify.trim() };
        }
        if (parseBoolFlag(params.notify)) {
          return { shouldNotify: true, explicitEmail: undefined };
        }
        return { shouldNotify: false, explicitEmail: undefined };
      })();
      let notifiedEmail: string | null = null;
      if (notifyReq.shouldNotify && res.issue.status === "open") {
        const targetEmail = await resolveNotificationTargetEmail(
          c.env.DB,
          project,
          res.issue.id,
          notifyReq.explicitEmail,
        );
        const alreadyAssignedToTarget =
          res.issue.assigneeType === "human" &&
          res.issue.assigneeLabel.trim().toLowerCase() === targetEmail;
        if (!alreadyAssignedToTarget) {
          await notifyIssueUser(c.env.DB, {
            projectId: project.id,
            issueId: res.issue.id,
            userEmail: targetEmail,
            commentId: res.comment.id,
            notifiedAt: res.comment.createdAt,
          });
          notifiedEmail = targetEmail;
        }
      }

      const reassignedToHuman =
        res.issue.assigneeType === "human" &&
        (beforeIssue?.assigneeType !== "human" ||
          reassignTo === "human" ||
          (reassignEmail != null &&
            beforeIssue?.assigneeLabel?.toLowerCase() !==
              res.issue.assigneeLabel.toLowerCase()));
      const commentReason = reassignedToHuman
        ? "reassigned"
        : notifiedEmail && res.issue.assigneeType !== "human"
          ? "notified"
          : "updated";
      if (res.issue.assigneeType === "human" || urgent || notifiedEmail) {
        deps.runInBackground(
          c,
          notifyUserAssignedPush(c.env, {
            project,
            issue: res.issue,
            comment: res.comment,
            reason: commentReason,
            urgent,
            toEmail: notifiedEmail ?? reassignEmail,
          }),
        );
      }
      if (urgent) {
        const baseUrl = resolveBaseUrl(c.env, new URL(c.req.url).origin);
        deps.runInBackground(
          c,
          notifyUrgentIssueEmail(c.env, {
            projectId: project.id,
            issueId: res.issue.id,
            project,
            issue: res.issue,
            comment: res.comment,
            reason: commentReason === "notified" ? "updated" : commentReason,
            baseUrl,
            toEmail: notifiedEmail ?? reassignEmail,
            causeEventId: res.event.id,
          }),
        );
      }
      return c.json({
        ok: true,
        issue: compactIssueMutationReceipt(res.issue),
        commentId: res.comment.id,
        ...(notifiedEmail ? { notifiedEmail } : {}),
        urgentEmailTriggered: urgent,
      });
    }

    if (actionName === "reassign_issue") {
      const issueRef = String(params.issueId ?? params.issueNumber ?? "").trim();
      let resolvedIssueId = issueRef;
      if (/^#?\d+$/.test(issueRef)) {
        const byNum = await getIssueByNumber(
          c.env.DB,
          project.id,
          Number(issueRef.replace(/^#/, "")),
        );
        if (!byNum) return c.json({ error: `Issue #${issueRef} not found` }, 404);
        resolvedIssueId = byNum.id;
      }
      const rawToRaw = String(params.reassignTo ?? "").trim();
      const rawTo = rawToRaw.toLowerCase().replace(/^@+/, "");
      if (!rawTo) {
        throw new Error("reassignTo must be 'human', 'bot', an email, or an agent handle");
      }
      let reassignTo: AssigneeType;
      let reassignEmail = params.assigneeEmail
        ? String(params.assigneeEmail)
        : undefined;
      let targetBotLabel: string | undefined = params.assigneeLabel
        ? normalizeCanonicalAgentName(String(params.assigneeLabel))
        : undefined;
      if (rawTo === "human") {
        reassignTo = "human";
      } else if (rawTo.includes("@")) {
        reassignTo = "human";
        reassignEmail = reassignEmail ?? rawTo;
      } else if (rawTo === "bot") {
        reassignTo = "bot";
      } else {
        reassignTo = "bot";
        targetBotLabel = normalizeCanonicalAgentName(rawTo);
      }
      const waitHours =
        params.waitHours !== undefined && params.waitHours !== null
          ? Number(params.waitHours)
          : undefined;
      const res = await reassignIssue(c.env.DB, {
        projectId: project.id,
        issueId: resolvedIssueId,
        actor: agentName,
        reassignTo,
        reassignLabel:
          reassignTo === "bot" ? (targetBotLabel ?? agentName) : reassignEmail,
        waitHours: Number.isFinite(waitHours) ? waitHours : undefined,
      });
      await recordTurnIssueTouch(c.env.DB, project.id, turnCtx.turnId, res.issue.id);

      if (
        res.issue.status === "open" &&
        res.issue.assigneeType === "bot" &&
        res.issue.assigneeLabel &&
        res.issue.assigneeLabel.toLowerCase() !== agentName.toLowerCase() &&
        res.issue.nextWakeAt == null
      ) {
        const delegatedWake = await enqueueWakeEvent(c.env.DB, {
          projectId: project.id,
          kind: "issue.assigned",
          actor: agentName,
          targetAgent: res.issue.assigneeLabel.toLowerCase(),
          summary: `${agentName} reassigned #${res.issue.number} to @${res.issue.assigneeLabel}`,
          causeEventId: res.event.id,
          payload: {
            issueId: res.issue.id,
            issueNumber: res.issue.number,
            issueTitle: res.issue.title,
            assigneeLabel: res.issue.assigneeLabel,
          },
        });
        deps.runInBackground(
          c,
          dispatchAgentPushPings(c.env.DB, delegatedWake).catch(() => {}),
        );
      }

      if (
        res.issue.status === "open" &&
        res.issue.assigneeType === "bot" &&
        res.issue.nextWakeAt == null
      ) {
        await touchIssueWorkerRun(c.env.DB, {
          projectId: project.id,
          issueId: res.issue.id,
          issueNumber: res.issue.number,
          currentStep: "Working on issue",
          agentName,
        });
      } else {
        await finishAgentRun(c.env.DB, {
          projectId: project.id,
          role: "worker",
          issueId: res.issue.id,
          status: "done",
          summary:
            res.issue.assigneeType === "human"
              ? "Handed off to owner"
              : "Scheduled follow-up",
        });
      }

      if (res.issue.assigneeType === "human") {
        deps.runInBackground(
          c,
          notifyUserAssignedPush(c.env, {
            project,
            issue: res.issue,
            reason: "reassigned",
            toEmail: reassignEmail,
          }),
        );
      }
      return c.json({
        ok: true,
        issue: compactIssueMutationReceipt(res.issue),
      });
    }

    if (actionName === "update_document") {
      if (project.status === "killed") {
        throw new Error("Cannot update document on a killed project");
      }
      const explicitContent = normalizeAgentMarkdown(
        String(params.content ?? ""),
      ).trim();
      const useProposedDocEdit = parseBoolFlag(params.useProposedDocEdit);
      const summary = String(params.summary ?? "").trim();
      const reason = String(params.reason ?? "").trim();
      const hasIssueNumber =
        params.issueNumber !== undefined &&
        params.issueNumber !== null &&
        String(params.issueNumber).trim() !== "";
      const issueNumber = hasIssueNumber ? Number(params.issueNumber) : null;

      if (useProposedDocEdit && explicitContent) {
        throw new Error(
          "Pass either content or useProposedDocEdit: true, not both.",
        );
      }
      if (!useProposedDocEdit && !explicitContent) {
        throw new Error(
          "content is required (or pass useProposedDocEdit: true to commit the latest proposedDocEdit saved on issueNumber).",
        );
      }
      if (!summary) throw new Error("summary is required");
      if (!reason) throw new Error("reason is required");
      const docMetaRejected = rejectIfShellMangled(
        { summary, reason },
        "dcl doc update --file <path> ...",
      );
      if (docMetaRejected) return docMetaRejected;
      if (
        hasIssueNumber &&
        (!Number.isInteger(issueNumber) || (issueNumber ?? 0) <= 0)
      ) {
        throw new Error("issueNumber must be a positive integer");
      }
      if (useProposedDocEdit && issueNumber == null) {
        throw new Error(
          "issueNumber is required when useProposedDocEdit is true.",
        );
      }

      let content = explicitContent;
      let usedProposedDocEditSource: string | null = null;
      if (issueNumber != null) {
        const linkedIssue = await getIssueByNumber(
          c.env.DB,
          project.id,
          issueNumber,
        );
        if (!linkedIssue) {
          throw new Error(`Issue #${issueNumber} not found in this project`);
        }
        const proposal = resolveLatestProposedDocEdit(linkedIssue);
        const hasOwnerReply = (linkedIssue.comments ?? []).some((cm) =>
          isHumanAuthor(cm.author),
        );
        if (useProposedDocEdit && !hasOwnerReply) {
          throw new Error(
            `Cannot edit the document yet: no owner approval comment found on #${issueNumber}. Ask ${project.ownerEmail} for permission on #${issueNumber} first.`,
          );
        }
        if (useProposedDocEdit) {
          if (!proposal) {
            throw new Error(
              `No proposedDocEdit found on issue #${issueNumber}. Pass content directly or post a proposedDocEdit first.`,
            );
          }
          content = normalizeAgentMarkdown(proposal.text).trim();
          usedProposedDocEditSource = proposal.source;
        }
      }

      const baseVersion =
        params.baseVersion !== undefined && params.baseVersion !== null
          ? Number(params.baseVersion)
          : null;

      let contentToCommit = content;
      if (
        baseVersion != null &&
        Number.isInteger(baseVersion) &&
        baseVersion > 0
      ) {
        const latest = await getLatestDocVersion(c.env.DB, project.id);
        if (latest && latest.version > baseVersion) {
          const baseDoc = await getDocVersionByNumber(
            c.env.DB,
            project.id,
            baseVersion,
          );
          if (!baseDoc) {
            throw new Error(
              `Document advanced to v${latest.version} since v${baseVersion}. Read the latest document first and merge.`,
            );
          }
          const merged = mergeThreeWay(baseDoc.content, latest.content, content, {
            oursLabel: agentName,
            theirsLabel: `v${latest.version} (${latest.author})`,
          });
          if (merged.hasConflicts) {
            throw new Error(
              `Merge conflict with newer v${latest.version} (${latest.author}). Read the latest document and submit a cleanly merged update without overwriting v${latest.version}.`,
            );
          }
          contentToCommit = merged.merged;
        }
      }

      const { version } = await commitDocVersion(
        c.env.DB,
        project.id,
        contentToCommit,
        agentName,
        {
          message: summary,
          reason,
          issueNumber,
        },
      );
      if (issueNumber != null) {
        await recordTurnIssueTouchByNumber(
          c.env.DB,
          project.id,
          turnCtx.turnId,
          issueNumber,
        );
      }
      await updateClaireRunStep(
        c.env.DB,
        project.id,
        `Updated document to v${version.version}${issueNumber != null ? ` (#${issueNumber})` : ""}`,
        null,
        agentName,
      );
      let widgetWarnings: Array<{ title: string | null; error: string }> = [];
      if (extractDocumentWidgetCodes(contentToCommit).length > 0) {
        try {
          const secrets = await listVaultSecrets(c.env.DB, project.id);
          widgetWarnings = validateDocumentWidgetsStatic(
            contentToCommit,
            secrets.map((s) => s.name),
          );
        } catch {
          // Best-effort static check; never block document update
        }
      }
      return c.json({
        ok: true,
        version,
        receipt: `doc@v${version.version}`,
        ...(usedProposedDocEditSource
          ? { source: usedProposedDocEditSource }
          : {}),
        ...(widgetWarnings.length > 0 ? { widgetWarnings } : {}),
      });
    }

    if (actionName === "close_issue") {
      const normalizedSummary = normalizeAgentMarkdown(String(params.summary ?? ""));
      const rejected = rejectIfShellMangled(
        { summary: normalizedSummary },
        "dcl issue close <N> --summary-file - <<'EOF'",
      );
      if (rejected) return rejected;

      const issueRef = String(params.issueId ?? params.issueNumber ?? "").trim();
      let resolvedIssueId = issueRef;
      if (/^#?\d+$/.test(issueRef)) {
        const byNum = await getIssueByNumber(
          c.env.DB,
          project.id,
          Number(issueRef.replace(/^#/, "")),
        );
        if (!byNum) return c.json({ error: `Issue #${issueRef} not found` }, 404);
        resolvedIssueId = byNum.id;
      }

      const res = await closeIssueByAgent(c.env.DB, {
        projectId: project.id,
        issueId: resolvedIssueId,
        summary: normalizedSummary,
        closureReceipt: String(params.closureReceipt ?? ""),
        actor: agentName,
        model: turnCtx.model,
        turnId: turnCtx.turnId,
      });
      await recordTurnIssueTouch(c.env.DB, project.id, turnCtx.turnId, res.issue.id);
      await updateClaireRunStep(
        c.env.DB,
        project.id,
        `Closed #${res.issue.number}`,
        null,
        agentName,
      );
      await finishAgentRun(c.env.DB, {
        projectId: project.id,
        role: "worker",
        issueId: res.issue.id,
        status: "done",
        summary: `Closed #${res.issue.number}`,
      });
      return c.json({ ok: true, issue: res.issue });
    }

    if (actionName === "propose_kill_project") {
      const title = String(params.title ?? `Kill proposal for ${project.name}`);
      const postMortem = normalizeAgentMarkdown(String(params.postMortem ?? ""));
      const rejected = rejectIfShellMangled({ title, postMortem });
      if (rejected) return rejected;

      const urgent = parseBoolFlag(params.urgent);
      const res = await openIssue(c.env.DB, {
        project,
        actor: agentName,
        title,
        body: `${postMortem}\n\n**Receipts:**\n${normalizeAgentMarkdown(String(params.receipts ?? ""))}`,
        kind: "kill_proposal",
        tagLabel:
          params.tagLabel !== undefined && params.tagLabel !== null
            ? String(params.tagLabel)
            : "kill proposal",
        tagColor:
          params.tagColor !== undefined && params.tagColor !== null
            ? String(params.tagColor)
            : "red",
        assigneeType: "human",
        assigneeLabel: project.ownerEmail,
        bypassWip: true,
        model: turnCtx.model,
        turnId: turnCtx.turnId,
      });
      await recordTurnIssueTouch(c.env.DB, project.id, turnCtx.turnId, res.issue.id);
      await updateClaireRunStep(
        c.env.DB,
        project.id,
        `Opened kill proposal #${res.issue.number}`,
        null,
        agentName,
      );
      deps.runInBackground(
        c,
        notifyUserAssignedPush(c.env, {
          project,
          issue: res.issue,
          reason: "kill_proposal",
          urgent,
        }),
      );
      if (urgent) {
        const baseUrl = resolveBaseUrl(c.env, new URL(c.req.url).origin);
        deps.runInBackground(
          c,
          notifyUrgentIssueEmail(c.env, {
            projectId: project.id,
            issueId: res.issue.id,
            project,
            issue: res.issue,
            reason: "kill_proposal",
            baseUrl,
            causeEventId: res.event.id,
          }),
        );
      }
      return c.json({
        ok: true,
        issue: res.issue,
        urgentEmailTriggered: urgent,
      });
    }

    if (actionName === "post_highlight") {
      const parsed = sanitizeHighlightInput(params);
      if (!parsed.ok) {
        return c.json({ ok: false, error: parsed.error }, 400);
      }
      const rejected = rejectIfShellMangled(
        { title: parsed.value.title, tldr: parsed.value.tldr },
        "dcl highlight --body-file - <<'EOF'",
      );
      if (rejected) return rejected;
      const { highlight } = await createProjectHighlight(c.env.DB, {
        projectId: project.id,
        author: agentName,
        ...parsed.value,
      });
      await updateClaireRunStep(
        c.env.DB,
        project.id,
        `Posted highlight: ${highlight.tldr.slice(0, 80)}`,
        null,
        agentName,
      );
      return c.json({ ok: true, highlight });
    }

    if (actionName === "read_movie_material") {
      await updateClaireRunStep(
        c.env.DB,
        project.id,
        "Reading project history for movie highlights",
        null,
        agentName,
      );
      const digest = await buildMovieMaterialDigest(c.env.DB, project);
      return c.json(digest);
    }

    if (actionName === "save_movie_highlights") {
      const saved = await saveProjectMovieHighlights(c.env.DB, {
        projectId: project.id,
        subtitle:
          typeof params.subtitle === "string" ? params.subtitle : null,
        beats: params.beats,
      });
      await updateClaireRunStep(
        c.env.DB,
        project.id,
        `Saved ${saved.beats.length} movie highlights`,
        null,
        agentName,
      );
      await appendEvent(c.env.DB, {
        projectId: project.id,
        actor: agentName,
        action: "movie.highlights_saved",
        summary: `Curated ${saved.beats.length} project movie highlights${saved.subtitle ? `: ${saved.subtitle}` : ""}`,
        targetType: "project",
        targetId: project.id,
        metadata: {
          beatCount: saved.beats.length,
          subtitle: saved.subtitle,
          highlightedEventIds: saved.beats.flatMap((b) => b.eventIds ?? []),
        },
      });
      return c.json({
        ok: true,
        beatCount: saved.beats.length,
        generatedAt: saved.generatedAt,
      });
    }

    if (actionName === "experiment_verdict") {
      const issueRef = String(params.issueId ?? params.issueNumber ?? "").trim();
      let resolvedIssueId = issueRef;
      if (/^#?\d+$/.test(issueRef)) {
        const byNum = await getIssueByNumber(
          c.env.DB,
          project.id,
          Number(issueRef.replace(/^#/, "")),
        );
        if (!byNum) return c.json({ error: `Issue #${issueRef} not found` }, 404);
        resolvedIssueId = byNum.id;
      }
      const learning = normalizeAgentMarkdown(String(params.learning ?? ""));
      const rejected = rejectIfShellMangled(
        { learning },
        "dcl issue verdict <N> scale|pivot|kill --learning '...'",
      );
      if (rejected) return rejected;

      const verdictRaw = String(params.verdict ?? "").trim().toLowerCase();
      if (verdictRaw !== "scale" && verdictRaw !== "pivot" && verdictRaw !== "kill") {
        return c.json(
          { ok: false, error: "verdict must be 'scale', 'pivot', or 'kill'" },
          400,
        );
      }

      const res = await recordExperimentVerdict(c.env.DB, {
        projectId: project.id,
        issueId: resolvedIssueId,
        verdict: verdictRaw,
        learning,
        actor: agentName,
        closeIssue: params.closeIssue !== false && params.close !== false,
        closureReceipt:
          typeof params.closureReceipt === "string" ? params.closureReceipt : null,
        model: turnCtx.model,
        turnId: turnCtx.turnId,
      });
      await recordTurnIssueTouch(c.env.DB, project.id, turnCtx.turnId, res.issue.id);
      await updateClaireRunStep(
        c.env.DB,
        project.id,
        `Verdict ${verdictRaw.toUpperCase()} on #${res.issue.number}`,
        null,
        agentName,
      );
      return c.json({ ok: true, issue: res.issue });
    }

    if (actionName === "update_issue_activity") {
      const issueRef = String(params.issueId ?? params.issueNumber ?? "").trim();
      if (!issueRef) {
        return c.json({ ok: false, error: "issueNumber or issueId is required" }, 400);
      }
      const resolvedIssue = /^#?\d+$/.test(issueRef)
        ? await getIssueByNumber(
            c.env.DB,
            project.id,
            Number(issueRef.replace(/^#/, "")),
          )
        : await getIssueById(c.env.DB, project.id, issueRef);
      if (!resolvedIssue) {
        return c.json({ ok: false, error: `Issue ${issueRef} not found` }, 404);
      }

      const rawText = String(
        params.status ?? params.text ?? params.activity ?? "",
      )
        .replace(/[\r\n\t]+/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 160);
      const shouldClear = parseBoolFlag(params.clear) || !rawText;

      if (shouldClear) {
        await finishAgentRun(c.env.DB, {
          projectId: project.id,
          role: "worker",
          issueId: resolvedIssue.id,
          status: "done",
          summary: "Cleared live status",
        });
        return c.json({
          ok: true,
          issueNumber: resolvedIssue.number,
          status: null,
          cleared: true,
        });
      }

      if (resolvedIssue.status !== "open") {
        return c.json(
          { ok: false, error: `Issue #${resolvedIssue.number} is ${resolvedIssue.status}` },
          409,
        );
      }

      const rejected = rejectIfShellMangled(
        { status: rawText },
        "dcl issue status <N> '...'",
      );
      if (rejected) return rejected;

      const now = Date.now();
      await touchIssueWorkerRun(c.env.DB, {
        projectId: project.id,
        issueId: resolvedIssue.id,
        issueNumber: resolvedIssue.number,
        currentStep: rawText,
        agentName,
      });

      // Keep any active lock held by this agent on issue:<N> in sync so live UI stays consistent
      await c.env.DB
        .prepare(
          `UPDATE project_locks
           SET note = ?, updated_at = ?
           WHERE project_id = ? AND scope = ? AND owner = ? AND expires_at > ?`,
        )
        .bind(
          rawText,
          now,
          project.id,
          `issue:${resolvedIssue.number}`,
          agentName,
          now,
        )
        .run()
        .catch(() => {});

      await recordTurnIssueTouch(
        c.env.DB,
        project.id,
        turnCtx.turnId,
        resolvedIssue.id,
      );

      return c.json({
        ok: true,
        issueNumber: resolvedIssue.number,
        status: rawText,
        agentName,
      });
    }

    if (actionName === "reply_chat") {
      const targetEmail = normalizeChatEmail(
        String(params.userEmail ?? params.user ?? ""),
      );
      if (!targetEmail || !targetEmail.includes("@")) {
        return c.json(
          { ok: false, error: "userEmail is required for reply_chat" },
          400,
        );
      }
      const rawBody = normalizeEscapedNewlines(String(params.body ?? "")).trim();
      if (!rawBody) {
        return c.json({ ok: false, error: "body is required" }, 400);
      }
      const rejected = rejectIfShellMangled(
        { body: rawBody },
        `dcl chat reply --user ${targetEmail} --body-file - <<'EOF'`,
      );
      if (rejected) return rejected;

      const members = await listProjectMembers(c.env.DB, project.id);
      const isMember =
        normalizeChatEmail(project.ownerEmail) === targetEmail ||
        members.some((m) => normalizeChatEmail(m.email) === targetEmail);
      if (!isMember) {
        return c.json(
          {
            ok: false,
            error: `User ${targetEmail} is not a member of this project.`,
          },
          404,
        );
      }

      const body = normalizeAgentMarkdown(rawBody);
      const message = await appendUserChatMessage(c.env.DB, {
        projectId: project.id,
        userEmail: targetEmail,
        agentHandle: agentName,
        authorType: "agent",
        authorName: agentName,
        body,
        model: turnCtx.model,
        turnId: turnCtx.turnId,
      });

      const execCtx = getSafeExecutionCtx(c);
      const pushTask = notifyUserChatReplyPush(c.env, {
        project,
        toEmail: targetEmail,
        body,
      }).catch(() => undefined);
      if (execCtx) {
        execCtx.waitUntil(pushTask);
      } else {
        await pushTask;
      }

      return c.json({ ok: true, message }, 201);
    }

    if (actionName === "finish_cycle") {
      const explicitRole = resolveExplicitAgentRole(c, params);
      if (explicitRole && explicitRole !== "coordinator") {
        return c.json(
          {
            ok: false,
            code: "coordinator_only",
            error: `Only the coordinator may call finish_cycle (caller role: ${explicitRole}). Report back on the board instead.`,
          },
          403,
        );
      }
      const summary = String(params.summary ?? "Completed review").trim();
      const rejected = rejectIfShellMangled(
        { summary },
        "dcl finish --summary-file - <<'EOF'",
      );
      if (rejected) return rejected;
      const rawActiveNums = Array.isArray(params.activeIssueNumbers)
        ? params.activeIssueNumbers
        : [];
      const activeIssueNumbers = rawActiveNums
        .map((v) =>
          typeof v === "number"
            ? v
            : Number(String(v).replace(/^#/, "").trim()),
        )
        .filter((n) => Number.isInteger(n) && n > 0);
      const activeIssueIds = Array.isArray(params.activeIssueIds)
        ? params.activeIssueIds.map((v) => String(v).trim()).filter(Boolean)
        : [];

      await finishAgentRun(c.env.DB, {
        projectId: project.id,
        role: "claire",
        status: "done",
        summary,
      });

      captureServerEvent(c.env, getSafeExecutionCtx(c), {
        distinctId: project.ownerEmail,
        event: "agent_wake_completed",
        properties: { project_id: project.id },
      });

      const reconciled = await reconcileWorkerRunsOnFinishCycle(c.env.DB, {
        projectId: project.id,
        activeIssueNumbers,
        activeIssueIds,
      });
      await appendEvent(c.env.DB, {
        projectId: project.id,
        actor: agentName,
        action: "agent.finished",
        summary,
        targetType: "project",
        targetId: project.id,
        metadata:
          reconciled.activeIssueNumbers.length > 0
            ? { activeIssueNumbers: reconciled.activeIssueNumbers }
            : null,
      });
      return c.json({
        ok: true,
        activeIssueNumbers: reconciled.activeIssueNumbers,
        untrackedAgentIssues: reconciled.untrackedClaireIssues,
      });
    }

    return c.json({ error: `Unknown agent action: ${actionName}` }, 404);
  } catch (err) {
    return c.json(
      { ok: false, error: err instanceof Error ? err.message : String(err) },
      400,
    );
  }
};

export const registerControlPlaneRoutes = (
  app: DeclareApp,
  deps: ControlPlaneDeps,
) => {
  const requireProjectAdmin = async (
    c: AppContext,
    projectId: string,
    message = "Only project admins can connect an orchestrator or manage agent automation.",
  ) => {
    const access = await deps.getProjectAccess(c, projectId);
    if (!access) {
      return {
        ok: false as const,
        response: c.json({ error: "Project not found" }, 404),
      };
    }
    if (access.role !== "admin") {
      return {
        ok: false as const,
        response: c.json({ error: message, code: "admin_required" }, 403),
      };
    }
    return { ok: true as const, access };
  };

  const requireProjectCoordinator = async (
    c: AppContext,
    projectId: string,
    message = "Only project admins can connect an orchestrator to this project.",
  ) => {
    const admin = await requireProjectAdmin(c, projectId, message);
    if (!admin.ok) return admin;
    const { access } = admin;
    const actorEmail = (c.get("userEmail") ?? "").trim().toLowerCase();
    const coordinatorEmail = resolveProjectCoordinatorEmail(access.project);
    if (actorEmail && coordinatorEmail && actorEmail !== coordinatorEmail) {
      const coordRole = await getProjectMemberRole(
        c.env.DB,
        access.project,
        coordinatorEmail,
      ).catch(() => "admin" as const);
      if (coordRole === "admin") {
        return {
          ok: false as const,
          response: c.json(
            {
              error: `This project's coordinator is set to ${coordinatorEmail}. An admin can switch the coordinator in Collaborators or Connect Agent.`,
              code: "coordinator_mismatch",
              coordinatorEmail,
            },
            409,
          ),
        };
      }
    }
    return admin;
  };

  // --- API Tokens (CLI & external agents) ---
  app.get("/api/tokens", async (c) => {
    if (c.get("tokenProjectId")) {
      return c.json(
        { error: "Project-scoped tokens cannot manage API tokens" },
        403,
      );
    }
    const projectId = c.req.query("projectId") || null;
    const tokens = await listApiTokens(c.env.DB, c.get("userEmail"), projectId);
    return c.json({ tokens });
  });

  app.post("/api/tokens", async (c) => {
    if (c.get("tokenProjectId")) {
      return c.json(
        { error: "Project-scoped tokens cannot create API tokens" },
        403,
      );
    }
    const userEmail = c.get("userEmail");
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      projectId?: string | null;
      agentHandle?: string | null;
      scope?: ApiTokenScope;
    };
    const projectId = body.projectId ? String(body.projectId).trim() : null;
    if (projectId) {
      const access = await deps.getProjectAccess(c, projectId);
      if (!access) return c.json({ error: "Project not found" }, 404);
    }
    const scope = sanitizeApiTokenScope(body.scope);
    let agentHandle: string | null = null;
    if (body.agentHandle != null && String(body.agentHandle).trim()) {
      if (!projectId) {
        return c.json(
          { error: "projectId is required when creating an agent-bound token" },
          400,
        );
      }
      try {
        agentHandle = sanitizeAgentMemberHandle(body.agentHandle);
      } catch (err) {
        return c.json(
          { error: err instanceof Error ? err.message : "Invalid agentHandle" },
          400,
        );
      }
    }
    const created = await createApiToken(c.env.DB, {
      userEmail,
      projectId,
      agentHandle,
      name:
        body.name?.trim() ||
        (scope === "human"
          ? "Human API token"
          : agentHandle
            ? `${agentHandle} agent token`
            : "CLI token"),
      scope,
    });
    captureServerEvent(c.env, getSafeExecutionCtx(c), {
      distinctId: userEmail,
      event: "api_token_created",
      properties: { scope },
    });
    return c.json(created, 201);
  });

  app.delete("/api/tokens/:tokenId", async (c) => {
    if (c.get("tokenProjectId")) {
      return c.json(
        { error: "Project-scoped tokens cannot revoke API tokens" },
        403,
      );
    }
    const revoked = await revokeApiToken(
      c.env.DB,
      c.get("userEmail"),
      c.req.param("tokenId"),
    );
    if (!revoked) return c.json({ error: "Token not found" }, 404);
    return c.json({ ok: true });
  });

  // --- Agent Read & Mutation Endpoints ---
  app.get("/api/projects/:id/state", async (c) => {
    const access = await deps.getProjectAccess(c, c.req.param("id"));
    if (!access) return c.json({ error: "Project not found" }, 404);
    return handleAgentAction(c, deps, access.project, "read_project_state", {
      includeDocument: c.req.query("includeDocument"),
      includeFullDocument: c.req.query("includeFullDocument"),
      commentsPerIssue: c.req.query("commentsPerIssue"),
      closedIssuesLimit: c.req.query("closedIssuesLimit"),
      eventsLimit: c.req.query("eventsLimit"),
    });
  });

  app.get("/api/projects/:id/doc", async (c) => {
    const access = await deps.getProjectAccess(c, c.req.param("id"));
    if (!access) return c.json({ error: "Project not found" }, 404);
    return handleAgentAction(c, deps, access.project, "read_document", {
      version: c.req.query("version"),
      page: c.req.query("page"),
      offset: c.req.query("offset"),
      limit: c.req.query("limit"),
    });
  });

  app.get("/api/projects/:id/issues/:ref", async (c) => {
    const access = await deps.getProjectAccess(c, c.req.param("id"));
    if (!access) return c.json({ error: "Project not found" }, 404);
    const ref = c.req.param("ref");
    const isNum = /^#?\d+$/.test(ref);
    return handleAgentAction(c, deps, access.project, "read_issue", {
      ...(isNum ? { issueNumber: ref.replace(/^#/, "") } : { issueId: ref }),
      commentOffset: c.req.query("commentOffset"),
      commentLimit: c.req.query("commentLimit"),
      includeProposedDocEdit: c.req.query("includeProposedDocEdit"),
    });
  });

  app.get("/api/projects/:id/agent/chat", async (c) => {
    const admin = await requireProjectAdmin(
      c,
      c.req.param("id"),
      "Only project admins/agents can read project chat threads.",
    );
    if (!admin.ok) return admin.response;
    const { access } = admin;
    const agentHandle = resolveAgentIdentity(c);
    const rawUser = c.req.query("user")?.trim() || c.req.query("userEmail")?.trim() || "";
    const rawLimit = c.req.query("limit");
    const limit = rawLimit != null && rawLimit !== "" ? Number(rawLimit) : undefined;
    if (rawUser) {
      const userEmail = normalizeChatEmail(rawUser);
      const messages = await listUserChatMessages(c.env.DB, access.project.id, userEmail, {
        limit: limit != null && Number.isFinite(limit) ? limit : undefined,
        agentHandle,
      });
      return c.json({ userEmail, agentHandle, messages });
    }
    const threads = await listProjectChatThreads(c.env.DB, access.project.id, {
      pendingOnly: c.req.query("pending") === "true",
      agentHandle,
      limitUsers: 25,
      messagesPerUser: 5,
    });
    return c.json({ agentHandle, threads });
  });

  // --- Per-Project Agent Members (unified Human/Agent principals, scoped tokens & Vault allowlists) ---
  app.get("/api/projects/:id/members/agents", async (c) => {
    const access = await deps.getProjectAccess(c, c.req.param("id"));
    if (!access) return c.json({ error: "Project not found" }, 404);
    const agents = await listProjectAgentMembers(c.env.DB, access.project.id);
    return c.json({ agents });
  });

  app.post("/api/projects/:id/members/agents", async (c) => {
    const admin = await requireProjectAdmin(
      c,
      c.req.param("id"),
      "Only project admins can add or configure agent members.",
    );
    if (!admin.ok) return admin.response;
    if (c.get("tokenProjectId")) {
      return c.json(
        { error: "Project-scoped agent tokens cannot manage agent members." },
        403,
      );
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      handle?: string;
      displayName?: string | null;
      bio?: string | null;
      provider?: string | null;
      role?: AgentRole;
      allowedSecrets?: string[] | null;
      eventKinds?: string[] | null;
      pushUrl?: string | null;
      pushSecret?: string | null;
      createToken?: boolean;
      tokenName?: string;
    };
    try {
      const agent = await upsertProjectAgentMember(c.env.DB, {
        projectId: admin.access.project.id,
        handle: String(body.handle ?? ""),
        displayName: body.displayName,
        bio: body.bio,
        provider: body.provider,
        role: body.role,
        allowedSecrets: body.allowedSecrets,
        eventKinds: body.eventKinds,
        pushUrl: body.pushUrl,
        pushSecret: body.pushSecret,
      });
      const shouldMintToken = body.createToken !== false;
      const minted = shouldMintToken
        ? await createApiToken(c.env.DB, {
            userEmail: c.get("userEmail"),
            projectId: admin.access.project.id,
            agentHandle: agent.handle,
            name: body.tokenName?.trim() || `${agent.displayName} (${agent.handle})`,
            scope: "agent",
          })
        : null;
      const origin = resolveBaseUrl(c.env, new URL(c.req.url).origin);
      return c.json(
        {
          agent,
          ...(minted ? { token: minted.token, tokenInfo: minted.info } : {}),
          mcpUrl: `${origin}/mcp`,
        },
        201,
      );
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to save agent member" },
        400,
      );
    }
  });

  app.patch("/api/projects/:id/members/agents/:handle", async (c) => {
    const admin = await requireProjectAdmin(
      c,
      c.req.param("id"),
      "Only project admins can update agent members.",
    );
    if (!admin.ok) return admin.response;
    if (c.get("tokenProjectId")) {
      return c.json(
        { error: "Project-scoped agent tokens cannot update agent members." },
        403,
      );
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      displayName?: string | null;
      bio?: string | null;
      provider?: string | null;
      role?: AgentRole;
      allowedSecrets?: string[] | null;
      eventKinds?: string[] | null;
      pushUrl?: string | null;
      pushSecret?: string | null;
    };
    try {
      const existing = await getProjectAgentMember(
        c.env.DB,
        admin.access.project.id,
        c.req.param("handle"),
      );
      if (!existing) {
        return c.json({ error: "Agent member not found" }, 404);
      }
      const agent = await upsertProjectAgentMember(c.env.DB, {
        projectId: admin.access.project.id,
        handle: existing.handle,
        displayName: body.displayName,
        bio: body.bio,
        provider: body.provider,
        role: body.role,
        allowedSecrets: body.allowedSecrets,
        eventKinds: body.eventKinds,
        pushUrl: body.pushUrl,
        pushSecret: body.pushSecret,
      });
      return c.json({ agent });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to update agent member" },
        400,
      );
    }
  });

  app.delete("/api/projects/:id/members/agents/:handle", async (c) => {
    const admin = await requireProjectAdmin(
      c,
      c.req.param("id"),
      "Only project admins can remove agent members.",
    );
    if (!admin.ok) return admin.response;
    if (c.get("tokenProjectId")) {
      return c.json(
        { error: "Project-scoped agent tokens cannot remove agent members." },
        403,
      );
    }
    try {
      const res = await deleteProjectAgentMember(
        c.env.DB,
        admin.access.project.id,
        c.req.param("handle"),
      );
      if (!res.deleted) return c.json({ error: "Agent member not found" }, 404);
      return c.json({ ok: true, revokedTokens: res.revokedTokens });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to remove agent member" },
        400,
      );
    }
  });

  // --- Lease-based Event Claiming (Subscriptions API for multi-agent / cloud / MCP clients) ---
  app.post("/api/projects/:id/events/claim", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const body = (await c.req.json().catch(() => ({}))) as {
      limit?: number;
      leaseSeconds?: number;
      eventKinds?: string[] | null;
      allowConcurrent?: boolean;
    };
    const agentHandle = resolveAgentIdentity(c);
    try {
      const result = await claimAgentEvents(c.env.DB, {
        projectId: admin.access.project.id,
        agentHandle,
        limit: body.limit,
        leaseSeconds: body.leaseSeconds,
        eventKinds: body.eventKinds,
        allowConcurrent: Boolean(body.allowConcurrent),
      });
      return c.json(result);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to claim events" },
        400,
      );
    }
  });

  app.post("/api/projects/:id/claims/:claimId/heartbeat", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const body = (await c.req.json().catch(() => ({}))) as {
      leaseSeconds?: number;
      activityText?: string | null;
      issueNumber?: number | null;
    };
    const agentHandle = resolveAgentIdentity(c);
    const updated = await heartbeatEventClaim(c.env.DB, {
      projectId: admin.access.project.id,
      agentHandle,
      claimId: c.req.param("claimId"),
      leaseSeconds: body.leaseSeconds,
      activityText: body.activityText,
      issueNumber:
        body.issueNumber !== undefined
          ? sanitizeOptionalIssueNumber(body.issueNumber)
          : undefined,
    });
    if (!updated) {
      return c.json({ error: "Active claim not found for this agent" }, 404);
    }
    return c.json({ claim: updated });
  });

  app.post("/api/projects/:id/claims/:claimId/ack", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const agentHandle = resolveAgentIdentity(c);
    const acked = await ackEventClaim(c.env.DB, {
      projectId: admin.access.project.id,
      agentHandle,
      claimId: c.req.param("claimId"),
    });
    if (!acked) {
      return c.json({ error: "Claim not found for this agent" }, 404);
    }
    return c.json({ ok: true, claim: acked.claim, hasMore: acked.hasMore });
  });

  // --- Per-issue Agent Thread Subscriptions ---
  app.post("/api/projects/:id/issues/:ref/subscribe", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const ref = c.req.param("ref").trim();
    const issue = /^#?\d+$/.test(ref)
      ? await getIssueByNumber(
          c.env.DB,
          admin.access.project.id,
          Number(ref.replace(/^#/, "")),
        )
      : await getIssueById(c.env.DB, admin.access.project.id, ref);
    if (!issue) return c.json({ error: `Issue ${ref} not found` }, 404);
    const body = (await c.req.json().catch(() => ({}))) as {
      agentHandle?: string;
    };
    const bound = c.get("tokenAgentHandle")?.trim();
    const targetHandle = bound || body.agentHandle || resolveAgentIdentity(c);
    try {
      await subscribeAgentToIssue(
        c.env.DB,
        admin.access.project.id,
        issue.id,
        targetHandle,
      );
      const subscribers = await listIssueSubscribedAgents(
        c.env.DB,
        admin.access.project.id,
        issue.id,
      );
      return c.json({ ok: true, issueNumber: issue.number, subscribers });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to subscribe" },
        400,
      );
    }
  });

  app.delete("/api/projects/:id/issues/:ref/subscribe", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const ref = c.req.param("ref").trim();
    const issue = /^#?\d+$/.test(ref)
      ? await getIssueByNumber(
          c.env.DB,
          admin.access.project.id,
          Number(ref.replace(/^#/, "")),
        )
      : await getIssueById(c.env.DB, admin.access.project.id, ref);
    if (!issue) return c.json({ error: `Issue ${ref} not found` }, 404);
    const body = (await c.req.json().catch(() => ({}))) as {
      agentHandle?: string;
    };
    const bound = c.get("tokenAgentHandle")?.trim();
    const targetHandle =
      bound ||
      body.agentHandle ||
      c.req.query("agent") ||
      resolveAgentIdentity(c);
    try {
      await unsubscribeAgentFromIssue(
        c.env.DB,
        admin.access.project.id,
        issue.id,
        targetHandle,
      );
      const subscribers = await listIssueSubscribedAgents(
        c.env.DB,
        admin.access.project.id,
        issue.id,
      );
      return c.json({ ok: true, issueNumber: issue.number, subscribers });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Failed to unsubscribe" },
        400,
      );
    }
  });

  app.post("/api/projects/:id/claims/:claimId/release", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const agentHandle = resolveAgentIdentity(c);
    const released = await releaseEventClaim(c.env.DB, {
      projectId: admin.access.project.id,
      agentHandle,
      claimId: c.req.param("claimId"),
    });
    if (!released) {
      return c.json({ error: "Active claim not found for this agent" }, 404);
    }
    return c.json({ ok: true, claim: released });
  });

  app.post("/api/projects/:id/agent/:action", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const body = (await c.req.json().catch(() => ({}))) as Record<string, unknown>;
    return handleAgentAction(c, deps, admin.access.project, c.req.param("action"), body);
  });

  // --- External Event Log Injection (quiet by default; optional wake) ---
  app.post("/api/projects/:id/events", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const { access } = admin;
    if (access.project.status === "killed") {
      return c.json({ error: "Cannot log events to a killed project." }, 400);
    }

    const body = (await c.req.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return c.json({ error: "JSON object body is required" }, 400);
    }

    const defaultActor = c.req.header("x-declare-agent")?.trim()
      ? normalizeCanonicalAgentName(c.req.header("x-declare-agent")!)
      : c.get("userEmail") || "external";
    const parsed = sanitizeInjectedEventInput(body, defaultActor);
    if (!parsed.ok) {
      return c.json({ error: parsed.error }, 400);
    }

    const evt = await appendEvent(c.env.DB, {
      projectId: access.project.id,
      actor: parsed.value.actor,
      action: parsed.value.action,
      summary: parsed.value.summary,
      targetType: parsed.value.targetType,
      targetId: parsed.value.targetId,
      metadata: parsed.value.metadata,
    });

    let wakeEventId: number | null = null;
    let throttled = false;
    if (parsed.value.wake && access.project.status === "active") {
      const storm = await checkExternalWakeStorm(c.env.DB, {
        projectId: access.project.id,
        actor: parsed.value.actor,
      });
      if (storm.throttled) {
        throttled = true;
        if (storm.shouldAlert) {
          const alertSummary = `External source "${parsed.value.actor}" triggered ${storm.recentCount} wakes in 10m and was throttled. Block/rate-limit this source or switch it to quiet log-only events (wake: false) to protect token efficiency.`;
          const alertEvt = await appendEvent(c.env.DB, {
            projectId: access.project.id,
            actor: "system",
            action: "wake.storm_detected",
            summary: alertSummary,
            targetType: "external",
            targetId: parsed.value.actor,
          });
          const alertWake = await enqueueWakeEvent(c.env.DB, {
            projectId: access.project.id,
            kind: "wake.storm_detected",
            actor: parsed.value.actor,
            summary: alertSummary,
            payload: {
              sourceType: "external_event",
              actor: parsed.value.actor,
              recentCount: storm.recentCount,
            },
            causeEventId: alertEvt.id,
          });
          await markClaireStartingIfWatched(
            c.env.DB,
            access.project.id,
            alertSummary,
          );
          wakeEventId = alertWake.id;
        }
      } else {
        const wakeEvent = await enqueueWakeEvent(c.env.DB, {
          projectId: access.project.id,
          kind: parsed.value.action,
          actor: parsed.value.actor,
          summary: parsed.value.summary,
          payload: parsed.value.metadata,
          causeEventId: evt.id,
        });
        await markClaireStartingIfWatched(
          c.env.DB,
          access.project.id,
          parsed.value.summary,
        );
        wakeEventId = wakeEvent.id;
      }
    }

    return c.json({ ok: true, event: evt, wakeEventId, ...(throttled ? { throttled: true } : {}) }, 201);
  });

  // --- Unified Wake Events (JSON poll, server-side ack cursor, single-agent SSE stream) ---
  app.get("/api/projects/:id/events/wake", async (c) => {
    const admin = await requireProjectCoordinator(
      c,
      c.req.param("id"),
      "Only project admins can connect an orchestrator to this project.",
    );
    if (!admin.ok) return admin.response;
    const { access } = admin;
    const agentState = await getProjectAgentState(c.env.DB, access.project.id);
    const afterParam = c.req.query("afterId");
    const afterId =
      afterParam != null && afterParam.trim() !== ""
        ? Math.max(0, Number(afterParam) || 0)
        : agentState.ackedEventId;
    const limit = Number(c.req.query("limit") ?? 50) || 50;
    const [events, latestId] = await Promise.all([
      listWakeEventsAfter(c.env.DB, access.project.id, afterId, limit),
      getLatestWakeEventId(c.env.DB, access.project.id),
    ]);
    return c.json({ events, latestId, ackedEventId: agentState.ackedEventId });
  });

  app.post("/api/projects/:id/events/ack", async (c) => {
    const admin = await requireProjectAdmin(
      c,
      c.req.param("id"),
      "Only project admins can connect an orchestrator to this project.",
    );
    if (!admin.ok) return admin.response;
    const { access } = admin;
    const body = (await c.req.json().catch(() => ({}))) as {
      eventId?: number;
      eventIds?: number[];
      agentName?: string;
      turnFinished?: boolean;
    };
    const eventIds = Array.isArray(body.eventIds)
      ? body.eventIds
          .map((n) => Math.floor(Number(n)))
          .filter((n) => Number.isFinite(n) && n > 0)
      : [];
    const maxEventIdFromArray = eventIds.length > 0 ? Math.max(...eventIds) : 0;
    const rawEventId = Number(body.eventId ?? maxEventIdFromArray);
    if (!Number.isFinite(rawEventId) || rawEventId < 0) {
      return c.json({ error: "Valid eventId or eventIds is required" }, 400);
    }
    const rawAgentName =
      typeof body.agentName === "string" && body.agentName.trim()
        ? body.agentName.trim()
        : c.req.header("x-declare-agent")?.trim() || null;
    const agentName = rawAgentName
      ? normalizeCanonicalAgentName(rawAgentName).toLowerCase()
      : null;

    if (agentName) {
      await ackAgentWakeEvents(c.env.DB, access.project.id, agentName, rawEventId);
    }

    const isCoordinatorAck =
      !agentName || agentName === "coordinator" || agentName === "claire";
    const ackedEventId = isCoordinatorAck
      ? await ackProjectWakeEvents(c.env.DB, access.project.id, rawEventId)
      : (await getProjectAgentState(c.env.DB, access.project.id)).ackedEventId;

    if (body.turnFinished === true && isCoordinatorAck) {
      await finishAgentRun(c.env.DB, {
        projectId: access.project.id,
        role: "claire",
        status: "done",
        summary: "Turn completed",
      }).catch(() => {});
    }
    return c.json({
      ok: true,
      ackedEventId,
      ...(agentName ? { agentName, agentAckedEventId: rawEventId } : {}),
    });
  });

  // --- Lightweight Live Delta Poll (SPA fast 2s cadence) ---
  app.get("/api/projects/:id/live", async (c) => {
    const access = await deps.getProjectAccess(c, c.req.param("id"));
    if (!access) return c.json({ error: "Project not found" }, 404);
    const sinceEventId = c.req.query("sinceEventId") || null;
    const rawBoardSeq = c.req.query("sinceBoardSeq");
    const sinceBoardSeq =
      rawBoardSeq != null && rawBoardSeq.trim() !== ""
        ? Number(rawBoardSeq)
        : null;
    const delta = await getProjectLiveDelta(c.env.DB, access.project.id, {
      sinceEventId,
      sinceBoardSeq:
        sinceBoardSeq != null && Number.isFinite(sinceBoardSeq)
          ? sinceBoardSeq
          : null,
      viewerEmail: c.get("userEmail"),
    });
    return c.json(delta);
  });

  // --- Swarm Agents Roster, Heartbeat, Remote Control & Parking ---
  app.get("/api/projects/:id/agents", async (c) => {
    const access = await deps.getProjectAccess(c, c.req.param("id"));
    if (!access) return c.json({ error: "Project not found" }, 404);
    const agents = await listProjectAgents(c.env.DB, access.project.id);
    return c.json({ agents });
  });

  app.post("/api/projects/:id/agents", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const { access } = admin;
    if (access.project.status !== "active") {
      return c.json(
        { error: `Project is ${access.project.status}; cannot spawn workers.` },
        409,
      );
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      role?: AgentRole;
      parentName?: string | null;
      brief?: string;
      harness?: string | null;
      model?: string | null;
      channel?: string | null;
      channels?: string[] | null;
      workspaceMode?: AgentWorkspaceMode;
      workspaceBranch?: string | null;
      workspacePath?: string | null;
      tasks?: string[] | null;
      n?: number | null;
      count?: number | null;
      forkFrom?: string | null;
      issueNumber?: number | null;
    };
    const rawParentName =
      body.parentName?.trim() ||
      c.req.header("x-declare-agent")?.trim() ||
      "claire";
    const parentName = normalizeCanonicalAgentName(rawParentName);
    try {
      const created = await createProjectAgents(c.env.DB, {
        projectId: access.project.id,
        name: String(body.name ?? ""),
        role: body.role,
        parentName,
        brief: String(body.brief ?? ""),
        harness: body.harness ?? null,
        model: body.model ?? null,
        channel: body.channel ?? null,
        channels: body.channels ?? null,
        workspaceMode: body.workspaceMode,
        workspaceBranch: body.workspaceBranch ?? null,
        workspacePath: body.workspacePath ?? null,
        tasks: Array.isArray(body.tasks) ? body.tasks : null,
        count: body.count ?? body.n ?? null,
        forkFrom: body.forkFrom ?? null,
        issueNumber: sanitizeOptionalIssueNumber(body.issueNumber),
      });
      return c.json(
        {
          ok: true,
          agent: created.agents[0] ?? null,
          agents: created.agents,
          messages: created.messages,
          wakeEvents: created.wakeEvents,
        },
        201,
      );
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        400,
      );
    }
  });

  app.post("/api/projects/:id/agents/:name/heartbeat", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const body = (await c.req.json().catch(() => ({}))) as {
      role?: AgentRole;
      harness?: string | null;
      model?: string | null;
      state?: AgentState;
      activityText?: string | null;
      issueNumber?: number | null;
      lastErrorKind?: AgentErrorKind | null;
      lastErrorDetail?: string | null;
      quota?: Record<string, unknown> | null;
      workspaceBranch?: string | null;
      workspacePath?: string | null;
      ackControlId?: number | null;
      ackedControlId?: number | null;
    };
    try {
      const agent = await heartbeatProjectAgent(c.env.DB, {
        projectId: admin.access.project.id,
        name: c.req.param("name"),
        role: body.role,
        harness: body.harness,
        model: body.model,
        state: body.state,
        activityText: body.activityText,
        ...(body.issueNumber !== undefined
          ? { issueNumber: sanitizeOptionalIssueNumber(body.issueNumber) }
          : {}),
        lastErrorKind: body.lastErrorKind,
        lastErrorDetail: body.lastErrorDetail,
        quota: body.quota,
        workspaceBranch: body.workspaceBranch,
        workspacePath: body.workspacePath,
        ackControlId: body.ackControlId ?? body.ackedControlId,
      });
      return c.json({ ok: true, agent });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        400,
      );
    }
  });

  app.post("/api/projects/:id/agents/:name/control", async (c) => {
    const admin = await requireProjectAdmin(
      c,
      c.req.param("id"),
      "Only project admins or agents can control project workers.",
    );
    if (!admin.ok) return admin.response;
    const body = (await c.req.json().catch(() => ({}))) as {
      action?: AgentControlAction;
      model?: string | null;
      force?: boolean;
    };
    const actor = c.req.header("x-declare-agent")?.trim()
      ? normalizeCanonicalAgentName(c.req.header("x-declare-agent")!)
      : c.get("userEmail") || "admin";
    try {
      const res = await controlProjectAgent(c.env.DB, {
        projectId: admin.access.project.id,
        name: c.req.param("name"),
        action: (body.action ?? "none") as AgentControlAction,
        model: body.model ?? null,
        force: Boolean(body.force),
        actor,
      });
      return c.json({
        ok: true,
        agent: res.agent,
        controlId: res.controlId,
        wakeEvent: res.wakeEvent,
      });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        400,
      );
    }
  });

  app.post("/api/projects/:id/agents/:name/park", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const body = (await c.req.json().catch(() => ({}))) as {
      lastReadSeq?: number | null;
      since?: number | null;
      wakeMode?: AgentWakeMode;
    };
    try {
      const agent = await parkProjectAgent(c.env.DB, {
        projectId: admin.access.project.id,
        name: c.req.param("name"),
        lastReadSeq: body.lastReadSeq ?? body.since ?? null,
        wakeMode: body.wakeMode,
      });
      return c.json({ ok: true, agent });
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        400,
      );
    }
  });

  // --- Persistent Swarm Message Board ---
  app.get("/api/projects/:id/board", async (c) => {
    const access = await deps.getProjectAccess(c, c.req.param("id"));
    if (!access) return c.json({ error: "Project not found" }, 404);
    const rawSince = c.req.query("since");
    const since =
      rawSince != null && rawSince.trim() !== "" ? Number(rawSince) : null;
    const rawSeqs = c.req.query("seqs");
    const seqs = rawSeqs
      ? rawSeqs
          .split(",")
          .map((s) => Number(s.trim()))
          .filter((n) => Number.isFinite(n) && n > 0)
      : null;
    const channel = c.req.query("channel") || null;
    const limit = parseOptionalNumber(c.req.query("limit")) ?? 50;
    const readerAgent = c.req.header("x-declare-agent")?.trim()
      ? normalizeCanonicalAgentName(c.req.header("x-declare-agent")!)
      : null;

    const result = await listBoardMessages(c.env.DB, access.project.id, {
      since: since != null && Number.isFinite(since) ? since : null,
      seqs,
      channel,
      limit,
      readerAgent,
    });
    const includeStatus = parseBoolFlag(c.req.query("status"));
    if (includeStatus) {
      const agents = await listProjectAgents(c.env.DB, access.project.id);
      return c.json({ ...result, agents });
    }
    return c.json(result);
  });

  app.post("/api/projects/:id/board", async (c) => {
    const access = await deps.getProjectAccess(c, c.req.param("id"));
    if (!access) return c.json({ error: "Project not found" }, 404);
    if (access.project.status === "killed") {
      return c.json({ error: "Cannot post to board on a killed project" }, 400);
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      text?: string;
      channel?: string | null;
      issueNumber?: number | null;
      park?: boolean;
      wakeMode?: AgentWakeMode;
      agent?: string | null;
    };
    const isAgentAuth = c.get("authType") === "token";
    const agent = isAgentAuth
      ? resolveAgentIdentity(c, body as Record<string, unknown>)
      : c.get("userEmail");
    try {
      const res = await postBoardMessage(c.env.DB, {
        projectId: access.project.id,
        agent,
        text: String(body.text ?? ""),
        channel: body.channel ?? null,
        issueNumber:
          body.issueNumber != null && Number.isFinite(Number(body.issueNumber))
            ? Math.floor(Number(body.issueNumber))
            : null,
        park: Boolean(body.park),
        wakeMode: body.wakeMode,
        skipWakes: access.project.status !== "active",
      });
      return c.json(
        {
          ok: true,
          message: res.message,
          wokenAgents: res.wokenAgents,
          wakeEventIds: res.wakeEvents.map((e) => e.id),
        },
        201,
      );
    } catch (err) {
      return c.json(
        { ok: false, error: err instanceof Error ? err.message : String(err) },
        400,
      );
    }
  });

  app.get("/api/projects/:id/events/stream", async (c) => {
    const admin = await requireProjectCoordinator(
      c,
      c.req.param("id"),
      "Only project admins can connect an orchestrator to this project.",
    );
    if (!admin.ok) return admin.response;
    const { access } = admin;
    const actorEmail = (c.get("userEmail") ?? "").trim().toLowerCase();
    if (access.project.status !== "active") {
      return c.json(
        {
          error: `Project is ${access.project.status}; agent watchers only connect to active projects.`,
        },
        409,
      );
    }

    const projectId = access.project.id;
    const db = c.env.DB;
    const watcherId =
      c.req.query("watcherId")?.trim() ||
      `sse_${crypto.randomUUID().slice(0, 12)}`;
    const rawWatcherLabel =
      c.req.query("watcherLabel")?.trim() ||
      c.req.header("x-declare-agent")?.trim() ||
      "claire";
    const watcherLabel =
      rawWatcherLabel.toLowerCase() === "coordinator"
        ? "claire"
        : rawWatcherLabel;
    const takeover = parseBoolFlag(c.req.query("takeover"));

    const claim = await claimProjectWatcher(db, {
      projectId,
      watcherId,
      label: watcherLabel,
      takeover,
    });
    if (!claim.claimed) {
      return c.json(
        {
          error: `Another agent is already connected to this project (${claim.activeWatcher?.label ?? "claire"}). Stop it or pass --takeover to replace it.`,
          code: "agent_already_connected",
          activeWatcher: claim.activeWatcher,
        },
        409,
      );
    }

    if (claim.isNewConnection) {
      captureServerEvent(c.env, getSafeExecutionCtx(c), {
        distinctId: access.project.ownerEmail,
        event: "agent_connected",
        properties: { project_id: access.project.id },
      });
    }

    const lastEventHeader = c.req.header("last-event-id");
    const afterQuery = c.req.query("afterId");
    const explicitCursor =
      (lastEventHeader != null && lastEventHeader.trim() !== ""
        ? Number(lastEventHeader)
        : afterQuery != null && afterQuery.trim() !== ""
          ? Number(afterQuery)
          : null);

    // Server-side subscription cursor stored in declare D1:
    // if no events have ever been acked on this project yet and no cursor was passed,
    // start at latestId (and persist it) so first connect doesn't replay ancient history.
    let cursor = claim.state.ackedEventId;
    if (explicitCursor != null && Number.isFinite(explicitCursor) && explicitCursor > cursor) {
      cursor = Math.floor(explicitCursor);
    } else if (cursor === 0 && explicitCursor == null) {
      cursor = await getLatestWakeEventId(db, projectId);
      if (cursor > 0) {
        await ackProjectWakeEvents(db, projectId, cursor).catch(() => {});
      }
    }

    const encoder = new TextEncoder();

    let streamCancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      async start(controller) {
        const send = (chunk: string) => {
          controller.enqueue(encoder.encode(chunk));
        };
        try {
          send(
            `event: connected\ndata: ${JSON.stringify({
              projectId,
              latestId: cursor,
              ackedEventId: claim.state.ackedEventId,
              watcherId,
            })}\n\n`,
          );

          // Hold SSE open for up to ~25s per request; client reconnects automatically with Last-Event-ID
          const deadline = Date.now() + 25_000;
          let tick = 0;
          while (Date.now() < deadline && !c.req.raw.signal.aborted && !streamCancelled) {
            const events = await listWakeEventsAfter(db, projectId, cursor, 50);
            for (const ev of events) {
              cursor = Math.max(cursor, ev.id);
              send(`id: ${ev.id}\nevent: wake\ndata: ${JSON.stringify(ev)}\n\n`);
            }
            tick += 1;
            if (tick % 4 === 0) {
              const stillOwner = await heartbeatProjectWatcher(db, {
                projectId,
                watcherId,
                label: watcherLabel,
              }).catch(() => true);
              if (!stillOwner) {
                const latestProject = await getProjectById(db, projectId).catch(
                  () => null,
                );
                const latestCoordinator = latestProject
                  ? resolveProjectCoordinatorEmail(latestProject)
                  : null;
                const reason =
                  latestCoordinator &&
                  actorEmail &&
                  latestCoordinator !== actorEmail
                    ? `Project coordinator switched to ${latestCoordinator}`
                    : "Another watcher took over this project";
                send(
                  `event: evicted\ndata: ${JSON.stringify({
                    reason,
                  })}\n\n`,
                );
                break;
              }
            }
            if (events.length === 0 && tick % 4 === 0) {
              send(`: ping ${Date.now()}\n\n`);
            }
            if (Date.now() + 1_500 >= deadline) break;
            await sleep(1_500);
          }
        } catch {
          // Stream closed by client or runtime
          streamCancelled = true;
        } finally {
          // Do not release the watcher lease or clear live runs/working agents
          // on transient SSE stream close/abort: edge resets, NAT drops, and
          // normal 25s reconnect cycles must keep active_watcher_id and live
          // activity intact. Explicit shutdowns release and clean up live
          // runs/agents via POST /api/projects/:id/events/disconnect;
          // ungraceful crashes expire naturally after WATCHER_ONLINE_TTL_MS.
          try {
            controller.close();
          } catch {
            // already closed
          }
        }
      },
      cancel() {
        streamCancelled = true;
      },
    });

    return new Response(stream, {
      status: 200,
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-store, must-revalidate",
        Connection: "keep-alive",
      },
    });
  });

  app.post("/api/projects/:id/events/disconnect", async (c) => {
    const admin = await requireProjectAdmin(
      c,
      c.req.param("id"),
      "Only project admins can disconnect an orchestrator on this project.",
    );
    if (!admin.ok) return admin.response;
    const projectId = admin.access.project.id;
    const body = (await c.req.json().catch(() => ({}))) as { watcherId?: string };
    const watcherId = String(body.watcherId ?? "").trim();
    if (!watcherId) {
      return c.json({ error: "watcherId is required" }, 400);
    }
    const released = await releaseProjectWatcher(c.env.DB, projectId, watcherId);
    if (released) {
      await Promise.all([
        finishAllRunningAgentRuns(
          c.env.DB,
          projectId,
          "Agent disconnected",
        ).catch(() => {}),
        clearWorkingAgentsOnDisconnect(c.env.DB, projectId).catch(() => {}),
      ]);
    }
    return c.json({ ok: true });
  });

  // --- Cooperative TTL Lock API ---
  app.get("/api/projects/:id/locks", async (c) => {
    const access = await deps.getProjectAccess(c, c.req.param("id"));
    if (!access) return c.json({ error: "Project not found" }, 404);
    const locks = await listActiveProjectLocks(c.env.DB, access.project.id);
    return c.json({ locks });
  });

  app.post("/api/projects/:id/locks/acquire", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const { access } = admin;
    const body = (await c.req.json().catch(() => ({}))) as {
      scope?: string;
      owner?: string;
      note?: string;
      ttlSeconds?: number;
      force?: boolean;
    };
    const owner = body.owner?.trim()
      ? normalizeCanonicalAgentName(body.owner)
      : resolveAgentIdentity(c, body);
    try {
      const res = await acquireProjectLock(c.env.DB, {
        projectId: access.project.id,
        scope: body.scope ?? "project",
        owner,
        note: body.note,
        ttlSeconds: body.ttlSeconds,
        force: Boolean(body.force),
      });
      if (res.acquired) {
        const lockIssueNum = parseLockIssueNumber(body.scope);
        const turnId = sanitizeTurnId(c.req.header("x-declare-turn-id"));
        if (lockIssueNum != null && turnId) {
          await recordTurnIssueTouchByNumber(
            c.env.DB,
            access.project.id,
            turnId,
            lockIssueNum,
          );
        }
      }
      return c.json(res, res.acquired ? 200 : 409);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : String(err) },
        400,
      );
    }
  });

  app.post("/api/projects/:id/locks/renew", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const { access } = admin;
    const body = (await c.req.json().catch(() => ({}))) as {
      scope?: string;
      owner?: string;
      note?: string;
      ttlSeconds?: number;
    };
    const owner = body.owner?.trim()
      ? normalizeCanonicalAgentName(body.owner)
      : resolveAgentIdentity(c, body);
    try {
      const res = await renewProjectLock(c.env.DB, {
        projectId: access.project.id,
        scope: body.scope ?? "project",
        owner,
        note: body.note,
        ttlSeconds: body.ttlSeconds,
      });
      if (res.renewed) {
        const lockIssueNum = parseLockIssueNumber(body.scope);
        const turnId = sanitizeTurnId(c.req.header("x-declare-turn-id"));
        if (lockIssueNum != null && turnId) {
          await recordTurnIssueTouchByNumber(
            c.env.DB,
            access.project.id,
            turnId,
            lockIssueNum,
          );
        }
      }
      return c.json(res, res.renewed ? 200 : 409);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : String(err) },
        400,
      );
    }
  });

  app.post("/api/projects/:id/locks/release", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const { access } = admin;
    const body = (await c.req.json().catch(() => ({}))) as {
      scope?: string;
      owner?: string;
      force?: boolean;
    };
    const owner = body.owner?.trim()
      ? normalizeCanonicalAgentName(body.owner)
      : c.req.header("x-declare-agent")?.trim()
        ? normalizeCanonicalAgentName(c.req.header("x-declare-agent")!)
        : null;
    try {
      const res = await releaseProjectLock(c.env.DB, {
        projectId: access.project.id,
        scope: body.scope ?? "project",
        owner,
        force: Boolean(body.force),
      });
      return c.json(res, res.heldBy ? 409 : 200);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : String(err) },
        400,
      );
    }
  });

  app.delete("/api/projects/:id/locks/:scope", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const { access } = admin;
    const rawOwner = c.req.query("owner") || c.req.header("x-declare-agent") || null;
    const owner = rawOwner?.trim() ? normalizeCanonicalAgentName(rawOwner) : null;
    const force = parseBoolFlag(c.req.query("force"));
    try {
      const res = await releaseProjectLock(c.env.DB, {
        projectId: access.project.id,
        scope: decodeURIComponent(c.req.param("scope")),
        owner,
        force,
      });
      return c.json(res, res.heldBy ? 409 : 200);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : String(err) },
        400,
      );
    }
  });

  // --- Hosted External Webhooks (Vault + @uri/safescript) ---
  app.get("/api/projects/:id/webhooks", async (c) => {
    const access = await deps.getProjectAccess(c, c.req.param("id"));
    if (!access) return c.json({ error: "Project not found" }, 404);
    const webhooks = await listProjectWebhooks(c.env.DB, access.project.id);
    return c.json({ webhooks });
  });

  app.post("/api/projects/:id/webhooks", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const { access } = admin;
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      filterCode?: string | null;
      decisionPrompt?: string | null;
      decisionThreshold?: number | null;
      secretName?: string | null;
      signatureHeader?: string | null;
      agentName?: string;
    };
    const rawCreatedBy =
      body.agentName?.trim() || c.req.header("x-declare-agent")?.trim() || null;
    const createdBy = rawCreatedBy
      ? normalizeCanonicalAgentName(rawCreatedBy)
      : c.get("userEmail");
    try {
      const created = await createProjectWebhook(c.env.DB, {
        projectId: access.project.id,
        name: body.name ?? "",
        filterCode: body.filterCode ?? null,
        decisionPrompt: body.decisionPrompt ?? null,
        decisionThreshold: body.decisionThreshold ?? null,
        secretName: body.secretName ?? null,
        signatureHeader: body.signatureHeader ?? null,
        createdBy,
      });
      const baseUrl = resolveBaseUrl(c.env, new URL(c.req.url).origin);
      const url = `${baseUrl}/hooks/${created.token}`;
      await appendEvent(c.env.DB, {
        projectId: access.project.id,
        actor: sanitizeAgentName(createdBy, c.get("userEmail")),
        action: "webhook.created",
        summary: `Created webhook "${created.webhook.name}"`,
        targetType: "webhook",
        targetId: created.webhook.id,
      });
      return c.json({ webhook: created.webhook, token: created.token, url }, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : String(err) },
        400,
      );
    }
  });

  app.patch("/api/projects/:id/webhooks/:webhookId", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const { access } = admin;
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      filterCode?: string | null;
      decisionPrompt?: string | null;
      decisionThreshold?: number | null;
      secretName?: string | null;
      signatureHeader?: string | null;
      agentName?: string;
    };
    const rawUpdatedBy =
      body.agentName?.trim() || c.req.header("x-declare-agent")?.trim() || null;
    const updatedBy = rawUpdatedBy
      ? normalizeCanonicalAgentName(rawUpdatedBy)
      : c.get("userEmail");
    try {
      const updated = await updateProjectWebhook(c.env.DB, {
        projectId: access.project.id,
        webhookId: c.req.param("webhookId"),
        ...(body.name !== undefined ? { name: body.name } : {}),
        ...(body.filterCode !== undefined ? { filterCode: body.filterCode } : {}),
        ...(body.decisionPrompt !== undefined
          ? { decisionPrompt: body.decisionPrompt }
          : {}),
        ...(body.decisionThreshold !== undefined
          ? { decisionThreshold: body.decisionThreshold }
          : {}),
        ...(body.secretName !== undefined ? { secretName: body.secretName } : {}),
        ...(body.signatureHeader !== undefined
          ? { signatureHeader: body.signatureHeader }
          : {}),
      });
      if (!updated) return c.json({ error: "Webhook not found" }, 404);
      await appendEvent(c.env.DB, {
        projectId: access.project.id,
        actor: sanitizeAgentName(updatedBy, c.get("userEmail")),
        action: "webhook.updated",
        summary: `Updated webhook "${updated.name}"`,
        targetType: "webhook",
        targetId: updated.id,
      });
      return c.json({ webhook: updated });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : String(err) },
        400,
      );
    }
  });

  app.delete("/api/projects/:id/webhooks/:webhookId", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const { access } = admin;
    const deleted = await deleteProjectWebhook(
      c.env.DB,
      access.project.id,
      c.req.param("webhookId"),
    );
    if (!deleted) return c.json({ error: "Webhook not found" }, 404);
    return c.json({ ok: true });
  });

  // Public inbound webhook endpoint (outside /api/* auth middleware)
  app.post("/hooks/:token", async (c) => {
    const webhook = await findProjectWebhookByToken(c.env.DB, c.req.param("token"));
    if (!webhook) return c.json({ error: "Webhook not found" }, 404);

    const project = await getProjectById(c.env.DB, webhook.projectId);
    if (!project || project.status !== "active") {
      return c.json({ ok: true, ignored: true, reason: "project_inactive" });
    }

    const rawBody = await c.req.text();
    let parsedBody: unknown = rawBody;
    try {
      parsedBody = rawBody ? JSON.parse(rawBody) : {};
    } catch {
      // Keep raw string body for non-JSON webhooks
    }

    const headers: Record<string, string> = {};
    c.req.raw.headers.forEach((val, key) => {
      headers[key.toLowerCase()] = val;
    });

    const vaultSecrets = await listDecryptedVaultSecrets(
      c.env.DB,
      getVaultKey(c.env),
      project.id,
    );

    // Optional HMAC-SHA256 verification against a Vault secret
    if (webhook.secretName && webhook.signatureHeader) {
      const secret = vaultSecrets.find(
        (s) => s.name.toLowerCase() === webhook.secretName!.toLowerCase(),
      );
      if (!secret) {
        return c.json(
          { error: `Configured Vault secret "${webhook.secretName}" not found` },
          500,
        );
      }
      const validSig = await verifyWebhookHmacSha256({
        secret: secret.value,
        rawBody,
        signatureHeaderValue: headers[webhook.signatureHeader.toLowerCase()] ?? null,
      });
      if (!validSig) {
        return c.json({ error: "Invalid webhook signature" }, 401);
      }
    }

    await recordWebhookTrigger(c.env.DB, webhook.id);

    let notify = true;
    let shouldLog = true;
    let summary = `Webhook "${webhook.name}" received`;
    let wakePayload: Record<string, unknown> = {
      webhookId: webhook.id,
      webhookName: webhook.name,
      eventHeader:
        headers["x-github-event"] ?? headers["x-event-type"] ?? null,
      body:
        typeof parsedBody === "object" && parsedBody !== null
          ? parsedBody
          : { raw: String(parsedBody).slice(0, 4000) },
    };

    const decisionConfig = resolveDecisionConfigFromEnv(c.env);

    if (webhook.filterCode) {
      try {
        const filtered = await executeWebhookSafescriptFilter({
          code: webhook.filterCode,
          request: {
            method: c.req.method,
            headers,
            body: parsedBody,
            rawBody,
          },
          vaultSecrets,
          decisionConfig,
        });
        notify = filtered.notify;
        shouldLog = filtered.log;
        if (filtered.summary) summary = filtered.summary;
        if (filtered.payload) {
          wakePayload = {
            webhookId: webhook.id,
            webhookName: webhook.name,
            filtered: filtered.payload,
          };
        }
      } catch (err) {
        return c.json(
          {
            error: `Webhook filter error: ${err instanceof Error ? err.message : String(err)}`,
          },
          400,
        );
      }
    }

    if (!notify && !shouldLog) {
      return c.json({ ok: true, ignored: true });
    }

    if (!notify) {
      const evt = shouldLog
        ? await appendEvent(c.env.DB, {
            projectId: project.id,
            actor: `webhook:${webhook.name}`,
            action: "webhook.received",
            summary,
            targetType: "webhook",
            targetId: webhook.id,
          })
        : null;
      return c.json({
        ok: true,
        logged: true,
        eventId: evt?.id ?? null,
        wakeEventId: null,
      });
    }

    // Optional decision model gate at the end (via @uriv/chaff) to decide whether to trigger the agent
    let decisionResult: WebhookDecisionResult | null = null;
    if (webhook.decisionPrompt) {
      const secretPatterns = buildSafescriptRedactionPatterns({
        secrets: vaultSecrets,
        sentinelValues: [],
      });
      const decisionContext = scrubUnknownDeep(
        {
          webhookName: webhook.name,
          summary,
          eventHeader:
            headers["x-github-event"] ?? headers["x-event-type"] ?? null,
          payload: wakePayload,
        },
        secretPatterns,
      );
      try {
        decisionResult = await evaluateWebhookDecision({
          question: webhook.decisionPrompt,
          instructions: webhook.decisionPrompt,
          context: decisionContext,
          threshold: webhook.decisionThreshold ?? null,
          apiKey: decisionConfig.apiKey,
          provider: decisionConfig.provider,
        });
      } catch (err) {
        const rawMsg = err instanceof Error ? err.message : String(err);
        const safeMsg = scrubSecretsFromString(rawMsg, secretPatterns);
        return c.json(
          {
            error: `Webhook decision model error: ${safeMsg}`,
          },
          502,
        );
      }
      if (!decisionResult.trigger) {
        return c.json({
          ok: true,
          ignored: true,
          triggered: false,
          reason: "decision_model_rejected",
          decision: decisionResult,
        });
      }
      wakePayload = {
        ...wakePayload,
        decision: decisionResult,
      };
    }

    // Protect token efficiency: throttle spammy webhooks and alert Claire to tighten or disable them
    const webhookActor = `webhook:${webhook.name}`;
    const storm = await checkExternalWakeStorm(c.env.DB, {
      projectId: project.id,
      actor: webhookActor,
    });
    if (storm.throttled) {
      let alertWakeId: number | null = null;
      if (storm.shouldAlert) {
        const alertSummary = `Spammy webhook "${webhook.name}" (${webhook.id}) triggered ${storm.recentCount} wakes in 10m and was throttled. Tighten its filter or decision prompt immediately with \`dcl webhook update ${webhook.id} --filter-file ...\` / \`--decision-prompt "..."\` (using \`{ log: true, notify: false }\` for non-urgent events) or disable it with \`dcl webhook delete ${webhook.id}\` to protect token efficiency.`;
        const alertEvt = await appendEvent(c.env.DB, {
          projectId: project.id,
          actor: "system",
          action: "wake.storm_detected",
          summary: alertSummary,
          targetType: "webhook",
          targetId: webhook.id,
        });
        const alertWake = await enqueueWakeEvent(c.env.DB, {
          projectId: project.id,
          kind: "wake.storm_detected",
          actor: webhookActor,
          summary: alertSummary,
          payload: {
            sourceType: "webhook",
            webhookId: webhook.id,
            webhookName: webhook.name,
            hasFilter: Boolean(webhook.filterCode),
            hasDecisionPrompt: Boolean(webhook.decisionPrompt),
            recentCount: storm.recentCount,
          },
          causeEventId: alertEvt.id,
        });
        await markClaireStartingIfWatched(c.env.DB, project.id, alertSummary);
        alertWakeId = alertWake.id;
      }
      return c.json({
        ok: true,
        throttled: true,
        reason: "wake_storm_throttled",
        alertWakeId,
      });
    }

    const evt = shouldLog
      ? await appendEvent(c.env.DB, {
          projectId: project.id,
          actor: webhookActor,
          action: "webhook.received",
          summary,
          targetType: "webhook",
          targetId: webhook.id,
          ...(decisionResult
            ? { metadata: { decision: decisionResult } }
            : {}),
        })
      : null;

    const wakeEvent = await enqueueWakeEvent(c.env.DB, {
      projectId: project.id,
      kind: "webhook.received",
      actor: webhookActor,
      summary,
      payload: wakePayload,
      causeEventId: evt?.id ?? null,
    });
    await markClaireStartingIfWatched(c.env.DB, project.id, summary);

    return c.json({
      ok: true,
      eventId: evt?.id ?? null,
      wakeEventId: wakeEvent.id,
      ...(decisionResult ? { decision: decisionResult } : {}),
    });
  });

  // --- Recurring D1 Schedules ---
  app.get("/api/projects/:id/schedules", async (c) => {
    const access = await deps.getProjectAccess(c, c.req.param("id"));
    if (!access) return c.json({ error: "Project not found" }, 404);
    const schedules = await listProjectSchedules(c.env.DB, access.project.id);
    return c.json({ schedules });
  });

  app.post("/api/projects/:id/schedules", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const { access } = admin;
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      prompt?: string;
      intervalMinutes?: number;
      oneShot?: boolean;
      delayMinutes?: number;
      inMinutes?: number;
      waitHours?: number;
      inHours?: number;
      firstRunAt?: number | string | null;
      agentName?: string;
    };
    const rawCreatedBy =
      body.agentName?.trim() || c.req.header("x-declare-agent")?.trim() || null;
    const createdBy = rawCreatedBy
      ? normalizeCanonicalAgentName(rawCreatedBy)
      : c.get("userEmail");
    const firstRunAt = parseUsageTimestamp(body.firstRunAt);
    const rawDelayMins = parseOptionalNumber(body.delayMinutes ?? body.inMinutes);
    const rawDelayHours = parseOptionalNumber(body.waitHours ?? body.inHours);
    const delayMinutes =
      rawDelayMins != null && rawDelayMins > 0
        ? rawDelayMins
        : rawDelayHours != null && rawDelayHours > 0
          ? rawDelayHours * 60
          : undefined;
    const isOneShot =
      body.oneShot === true ||
      body.intervalMinutes === 0 ||
      (body.intervalMinutes === undefined &&
        (delayMinutes != null || firstRunAt != null));
    try {
      const schedule = await createProjectSchedule(c.env.DB, {
        projectId: access.project.id,
        name: body.name ?? "",
        prompt: body.prompt ?? "",
        intervalMinutes: isOneShot ? 0 : Number(body.intervalMinutes ?? 60),
        oneShot: isOneShot,
        delayMinutes,
        firstRunAt,
        createdBy,
      });
      await appendEvent(c.env.DB, {
        projectId: access.project.id,
        actor: sanitizeAgentName(createdBy, c.get("userEmail")),
        action: "schedule.created",
        summary: schedule.oneShot
          ? `Scheduled one-shot wakeup "${schedule.name}"`
          : `Created schedule "${schedule.name}" (every ${schedule.intervalMinutes}m)`,
        targetType: "schedule",
        targetId: schedule.id,
      });
      return c.json({ schedule }, 201);
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : String(err) },
        400,
      );
    }
  });

  app.delete("/api/projects/:id/schedules/:scheduleId", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const { access } = admin;
    const deleted = await deleteProjectSchedule(
      c.env.DB,
      access.project.id,
      c.req.param("scheduleId"),
    );
    if (!deleted) return c.json({ error: "Schedule not found" }, 404);
    return c.json({ ok: true });
  });

  // --- Host-Scoped Vault Secret Listing & Server-Side HTTP Proxy ---
  app.get("/api/projects/:id/vault", async (c) => {
    const access = await deps.getProjectAccess(c, c.req.param("id"));
    if (!access) return c.json({ error: "Project not found" }, 404);
    const secrets = await listVaultSecrets(c.env.DB, access.project.id);
    return c.json({
      secrets: secrets.map((s) => ({
        id: s.id,
        name: s.name,
        hosts: s.hosts,
        hint: s.hint,
        kind: s.kind ?? "static",
        oauth: s.oauth ?? null,
        updatedAt: s.updatedAt,
      })),
    });
  });

  app.post("/api/projects/:id/vault/refresh", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const { access } = admin;
    if (access.project.status !== "active") {
      return c.json(
        {
          error: `Cannot refresh Vault tokens while project is ${access.project.status}`,
        },
        400,
      );
    }
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      secretName?: string;
      secretId?: string;
    };
    const result = await refreshStoredOAuthSecret(c.env.DB, getVaultKey(c.env), {
      projectId: access.project.id,
      secretId: body.secretId,
      secretName: body.name ?? body.secretName,
    });
    if (!result.ok) {
      return c.json({ error: result.error }, result.status as 400 | 404 | 502);
    }
    return c.json({ ok: true, secret: result.secret });
  });

  app.get("/api/projects/:id/vault/logs", async (c) => {
    const access = await deps.getProjectAccess(c, c.req.param("id"));
    if (!access) return c.json({ error: "Project not found" }, 404);
    const rawLimit = c.req.query("limit");
    const parsedLimit = rawLimit ? Number(rawLimit) : NaN;
    const limit = Number.isFinite(parsedLimit)
      ? Math.max(1, Math.min(500, Math.floor(parsedLimit)))
      : 150;
    const secretName = c.req.query("secret")?.trim() || null;
    const logs = await listVaultAccessLogs(c.env.DB, access.project.id, {
      limit,
      secretName,
    });
    return c.json({ logs });
  });

  app.post("/api/projects/:id/vault/proxy", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const { access } = admin;
    if (access.project.status !== "active") {
      return c.json(
        {
          error: `Cannot proxy Vault requests while project is ${access.project.status}`,
        },
        400,
      );
    }

    const actor = resolveAgentIdentity(c);

    const headerUrl = c.req.header("x-declare-proxy-url");
    const isRawMode = Boolean(headerUrl);

    let proxyReq: VaultProxyRequestInput;
    if (isRawMode) {
      const methodHeader = c.req.header("x-declare-proxy-method") ?? undefined;
      const rawHeadersHeader = c.req.header("x-declare-proxy-headers");
      let parsedHeaders:
        | Array<[string, string]>
        | Record<string, string>
        | undefined;
      if (rawHeadersHeader) {
        try {
          parsedHeaders = JSON.parse(rawHeadersHeader) as
            | Array<[string, string]>
            | Record<string, string>;
        } catch {
          return c.json(
            { error: "Invalid JSON in X-Declare-Proxy-Headers" },
            400,
          );
        }
      }
      const rawBodyBuf = await c.req.arrayBuffer();
      const bodyBytes =
        rawBodyBuf.byteLength > 0 ? new Uint8Array(rawBodyBuf) : null;
      proxyReq = {
        url: headerUrl!,
        method: methodHeader,
        headers: parsedHeaders,
        body: bodyBytes,
        contentType: c.req.header("content-type") ?? null,
      };
    } else {
      const payload = (await c.req.json().catch(() => null)) as {
        url?: string;
        method?: string;
        headers?: Array<[string, string]> | Record<string, string>;
        body?: string | null;
      } | null;
      if (!payload || typeof payload !== "object") {
        return c.json(
          {
            error:
              "Expected JSON body { url, method?, headers?, body? } or X-Declare-Proxy-Url header.",
          },
          400,
        );
      }
      proxyReq = {
        url: String(payload.url ?? ""),
        method: payload.method,
        headers: payload.headers,
        body: payload.body ?? null,
      };
    }

    let targetHost: string | null = null;
    try {
      targetHost = new URL(proxyReq.url).hostname || null;
    } catch {
      targetHost = null;
    }
    const referencedNames = extractReferencedSecretNames(proxyReq);
    const secretScope = await checkAgentVaultSecretAccess(
      c.env.DB,
      access.project.id,
      actor,
      referencedNames,
    );
    if (!secretScope.ok) {
      await appendVaultAccessLog(c.env.DB, {
        projectId: access.project.id,
        actor,
        action: "vault.proxy_blocked",
        method: proxyReq.method ?? "GET",
        host: targetHost,
        path: null,
        status: 403,
        secretsUsed: secretScope.disallowedSecrets,
        errorCode: "vault_secret_not_allowed",
        summary: `Agent "${actor}" blocked from Vault secret(s): ${secretScope.disallowedSecrets.join(", ")}`,
        metadata: {
          method: proxyReq.method ?? "GET",
          host: targetHost,
          disallowedSecrets: secretScope.disallowedSecrets,
          code: "vault_secret_not_allowed",
        },
      });
      return c.json(
        {
          error: `Agent "${actor}" is not allowed to access Vault secret(s): ${secretScope.disallowedSecrets.join(", ")}`,
          code: "vault_secret_not_allowed",
          disallowedSecrets: secretScope.disallowedSecrets,
        },
        403,
      );
    }
    const resolvedSecrets = await resolveVaultSecretsWithOAuthRefresh({
      db: c.env.DB,
      masterSecret: getVaultKey(c.env),
      projectId: access.project.id,
      referencedNames,
      targetHost,
    });
    if (!resolvedSecrets.ok) {
      await appendVaultAccessLog(c.env.DB, {
        projectId: access.project.id,
        actor,
        action: "vault.proxy_blocked",
        method: proxyReq.method ?? "GET",
        host: targetHost,
        path: null,
        status: null,
        secretsUsed: [resolvedSecrets.secretName],
        errorCode: "oauth_refresh_failed",
        summary: `OAuth refresh failed for ${resolvedSecrets.secretName}`,
        metadata: {
          method: proxyReq.method ?? "GET",
          host: targetHost,
          secretName: resolvedSecrets.secretName,
          code: "oauth_refresh_failed",
        },
      });
      return c.json(
        {
          error: resolvedSecrets.error,
          code: "oauth_refresh_failed",
          secretName: resolvedSecrets.secretName,
        },
        502,
      );
    }

    const result = await executeVaultProxyRequest({
      request: proxyReq,
      vaultSecrets: resolvedSecrets.vaultSecrets,
    });
    const extraPatterns =
      resolvedSecrets.extraRedactionValues.length > 0
        ? buildVaultRedactionPatterns(
            resolvedSecrets.extraRedactionValues.map((value) => ({ value })),
          )
        : [];

    if (!result.ok) {
      if (
        result.code === "blocked_host" ||
        result.code === "host_not_allowed"
      ) {
        await appendVaultAccessLog(c.env.DB, {
          projectId: access.project.id,
          actor,
          action: "vault.proxy_blocked",
          method: result.method ?? null,
          host: result.host ?? null,
          path: result.path ?? null,
          status: null,
          secretsUsed: result.secretName ? [result.secretName] : [],
          errorCode: result.code,
          summary: `Blocked vault proxy ${result.method ?? "REQUEST"} ${result.host ?? ""}${result.path ?? ""}${result.secretName ? ` for ${result.secretName}` : ""}`,
          metadata: {
            method: result.method ?? null,
            host: result.host ?? null,
            path: result.path ?? null,
            secretName: result.secretName ?? null,
            allowedHosts: result.allowedHosts ?? null,
            code: result.code,
          },
        });
      }
      return c.json(
        {
          error:
            extraPatterns.length > 0
              ? scrubOAuthText(result.error, resolvedSecrets.extraRedactionValues)
              : result.error,
          code: result.code,
        },
        result.status as 400 | 403 | 502,
      );
    }

    await appendVaultAccessLog(c.env.DB, {
      projectId: access.project.id,
      actor,
      action: "vault.proxy",
      method: result.method,
      host: result.host,
      path: result.path,
      status: result.status,
      secretsUsed: result.secretsUsed,
      errorCode: null,
      summary: `Proxied ${result.method} ${result.host}${result.path} (${result.status}) using ${result.secretsUsed.join(", ")}`,
      metadata: {
        method: result.method,
        host: result.host,
        path: result.path,
        status: result.status,
        secretsUsed: result.secretsUsed,
        ...(result.unsubstitutedPlaceholders.length > 0
          ? { unsubstitutedPlaceholders: result.unsubstitutedPlaceholders }
          : {}),
      },
    });

    const contentTypeHeader =
      result.headers.find(([k]) => k.toLowerCase() === "content-type")?.[1] ?? null;
    const scrubbedBody =
      extraPatterns.length > 0
        ? scrubVaultBytes(new Uint8Array(result.body), extraPatterns, contentTypeHeader)
        : new Uint8Array(result.body);

    if (isRawMode) {
      const resHeaders = new Headers();
      for (const [k, v] of result.headers) {
        resHeaders.append(
          k,
          extraPatterns.length > 0
            ? scrubOAuthText(v, resolvedSecrets.extraRedactionValues)
            : v,
        );
      }
      resHeaders.set("x-declare-proxy-upstream-status", String(result.status));
      resHeaders.set(
        "x-declare-proxy-secrets-used",
        result.secretsUsed.join(", "),
      );
      if (result.unsubstitutedPlaceholders.length > 0) {
        resHeaders.set(
          "x-declare-proxy-unsubstituted-placeholders",
          result.unsubstitutedPlaceholders.join(", "),
        );
      }
      const emptyBodyStatus =
        result.status === 204 ||
        result.status === 205 ||
        result.status === 304 ||
        result.method === "HEAD";
      return new Response(emptyBodyStatus ? null : new Uint8Array(scrubbedBody), {
        status: result.status,
        statusText: result.statusText,
        headers: resHeaders,
      });
    }

    const headerObj: Record<string, string> = {};
    for (const [k, v] of result.headers) {
      const lower = k.toLowerCase();
      const val =
        extraPatterns.length > 0
          ? scrubOAuthText(v, resolvedSecrets.extraRedactionValues)
          : v;
      headerObj[lower] = headerObj[lower] ? `${headerObj[lower]}, ${val}` : val;
    }
    return c.json({
      status: result.status,
      statusText: result.statusText,
      ok: result.status >= 200 && result.status < 300,
      headers: headerObj,
      body: new TextDecoder("utf-8", { fatal: false }).decode(scrubbedBody),
      secretsUsed: result.secretsUsed,
      ...(result.unsubstitutedPlaceholders.length > 0
        ? { unsubstitutedPlaceholders: result.unsubstitutedPlaceholders }
        : {}),
    });
  });

  // --- Per-Project Token Usage Telemetry ---
  app.get("/api/projects/:id/usage", async (c) => {
    const access = await deps.getProjectAccess(c, c.req.param("id"));
    if (!access) return c.json({ error: "Project not found" }, 404);
    return handleAgentAction(c, deps, access.project, "read_usage", {
      hours: c.req.query("hours"),
      days: c.req.query("days"),
      since: c.req.query("since"),
      until: c.req.query("until"),
      model: c.req.query("model"),
      harness: c.req.query("harness"),
      turns: c.req.query("turns") ?? c.req.query("limit"),
      includeBuckets: c.req.query("includeBuckets"),
    });
  });

  app.post("/api/projects/:id/usage", async (c) => {
    const admin = await requireProjectAdmin(c, c.req.param("id"));
    if (!admin.ok) return admin.response;
    const { access } = admin;
    const body = (await c.req.json().catch(() => null)) as {
      harness?: string;
      model?: string | null;
      threadId?: string | null;
      turnId?: string | null;
      wakeIssueNumbers?: number[] | null;
      inputTokens?: number;
      cacheReadTokens?: number;
      cacheWriteTokens?: number;
      outputTokens?: number;
      costUsd?: number | null;
      durationMs?: number | null;
      subagentCount?: number;
      createdAt?: number;
    } | null;
    if (!body || typeof body !== "object") {
      return c.json({ error: "JSON usage payload is required" }, 400);
    }
    const totalCheck =
      Number(body.inputTokens ?? 0) +
      Number(body.cacheReadTokens ?? 0) +
      Number(body.cacheWriteTokens ?? 0) +
      Number(body.outputTokens ?? 0);
    if (!Number.isFinite(totalCheck) || totalCheck <= 0) {
      return c.json({ ok: true, skipped: true });
    }
    const res = await recordProjectUsage(c.env.DB, {
      projectId: access.project.id,
      harness: String(body.harness ?? "unknown"),
      model: body.model ?? null,
      threadId: body.threadId ?? null,
      turnId: body.turnId ?? c.req.header("x-declare-turn-id") ?? null,
      wakeIssueNumbers: Array.isArray(body.wakeIssueNumbers)
        ? body.wakeIssueNumbers
        : null,
      inputTokens: Number(body.inputTokens ?? 0),
      cacheReadTokens: Number(body.cacheReadTokens ?? 0),
      cacheWriteTokens: Number(body.cacheWriteTokens ?? 0),
      outputTokens: Number(body.outputTokens ?? 0),
      costUsd: body.costUsd ?? null,
      durationMs: body.durationMs ?? null,
      subagentCount: Number(body.subagentCount ?? 0),
      createdAt: body.createdAt,
    });
    return c.json({ ok: true, id: res.id, totalTokens: res.totalTokens }, 201);
  });
};
