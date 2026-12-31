import { parseDocGraph } from "../../src/lib/docGraph";
import { extractDeclareMediaRefsFromMarkdown } from "../../src/lib/media";
import { collapseDocumentModels } from "../../src/lib/modelSpec";
import { collapseDocumentWidgets } from "../../src/lib/widgetSpec";
import type {
  BrokenGraphSummary,
  DocVersion,
  Issue,
  IssueComment,
  LedgerEvent,
  ModelSummary,
  PendingProjectChatSummary,
  Project,
  ProjectLock,
  ProjectMember,
  ProjectSchedule,
  ProjectUsageCompact,
  ProjectWebhook,
  SharedFile,
  UsageBurnWindow,
  VaultSecret,
  WakeEvent,
  WidgetMetricSummary,
} from "../../src/types";
import {
  computeProposedDocDiff,
  formatCompactDiffItems,
  formatUnifiedDiff,
} from "./diff";

// Keep default read_project_state responses comfortably compact so agents
// never have to paginate on normal wake-ups.
export const DEFAULT_STATE_MAX_PRETTY_CHARS = 18_000;
export const INLINE_DOC_MAX_CHARS = 10_000;
export const DEFAULT_DOC_READ_LIMIT = 14_000;
export const MAX_DOC_READ_LIMIT = 60_000;

export interface ReadProjectStateOptions {
  includeFullDocument?: boolean;
  includeDocument?: boolean;
  commentsPerIssue?: number;
  closedIssuesLimit?: number;
  eventsLimit?: number;
}

export interface ReadDocumentOptions {
  page?: string;
  offset?: number;
  limit?: number;
}

export interface ReadIssueOptions {
  commentOffset?: number;
  commentLimit?: number;
  includeProposedDocEdit?: boolean;
}

const clampInt = (
  val: unknown,
  fallback: number,
  min: number,
  max: number,
): number => {
  if (val === undefined || val === null || val === "") return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(n)));
};

const truncateText = (
  text: string,
  maxChars: number,
): { text: string; truncated: boolean } => {
  if (text.length <= maxChars) return { text, truncated: false };
  const suffix = "…";
  return {
    text: `${text.slice(0, Math.max(0, maxChars - suffix.length)).trimEnd()}${suffix}`,
    truncated: true,
  };
};

const compactMediaRefsForState = (markdown: string) => {
  const refs = extractDeclareMediaRefsFromMarkdown(markdown);
  if (refs.length === 0) return null;
  return refs.map((r) => ({
    id: r.mediaId,
    url: r.url,
    kind: r.kind,
    ...(r.alt ? { alt: r.alt } : {}),
  }));
};

const compactCommentForState = (
  c: IssueComment,
  bodyMax: number,
  receiptMax: number,
) => {
  const body = truncateText(c.body, bodyMax);
  const media = compactMediaRefsForState(c.body);
  const out: Record<string, unknown> = {
    id: c.id,
    author: c.author,
    createdAt: c.createdAt,
    body: body.text,
  };
  if (body.truncated) out.bodyTruncated = true;
  if (media) out.media = media;
  if (c.receipt) {
    const rec = truncateText(c.receipt, receiptMax);
    out.receipt = rec.text;
    if (rec.truncated) out.receiptTruncated = true;
  }
  if (c.proposedDocEdit) {
    out.hasProposedDocEdit = true;
    out.proposedDocEditChars = c.proposedDocEdit.length;
  }
  if (c.actions && c.actions.length > 0) {
    out.actions = c.actions;
  }
  return out;
};

export const resolveLatestProposedDocEdit = (issue: {
  proposedDocEdit?: string | null;
  comments?: Array<Pick<IssueComment, "id" | "proposedDocEdit">>;
}): { source: string; text: string } | null => {
  const comments = issue.comments ?? [];
  for (let i = comments.length - 1; i >= 0; i--) {
    const text = comments[i].proposedDocEdit?.trim();
    if (text) {
      return { source: `comment:${comments[i].id}`, text };
    }
  }
  const issueText = issue.proposedDocEdit?.trim();
  if (issueText) {
    return { source: "issue", text: issueText };
  }
  return null;
};

const compactOpenIssueForState = (
  issue: Issue,
  opts: {
    commentsPerIssue: number;
    bodyMax: number;
    commentBodyMax: number;
    receiptMax: number;
    summaryOnly?: boolean;
  },
) => {
  const comments = issue.comments ?? [];
  const totalComments = comments.length;
  const take = opts.summaryOnly ? 0 : Math.max(0, opts.commentsPerIssue);
  const recentSlice = take > 0 ? comments.slice(-take) : [];
  const omittedCommentCount = Math.max(0, totalComments - recentSlice.length);

  const hasProposedDocEdit = Boolean(resolveLatestProposedDocEdit(issue));

  const out: Record<string, unknown> = {
    id: issue.id,
    number: issue.number,
    title: issue.title,
    assigneeType: issue.assigneeType,
    assigneeLabel: issue.assigneeLabel,
  };
  if (issue.kind !== "goal_blocker" || !opts.summaryOnly) out.kind = issue.kind;
  if (issue.tagLabel) out.tagLabel = issue.tagLabel;
  if (issue.tagColor && !opts.summaryOnly) out.tagColor = issue.tagColor;
  if (issue.parentIssueId) out.parentIssueId = issue.parentIssueId;
  if (issue.docExcerpt && !opts.summaryOnly) {
    out.docExcerpt = truncateText(issue.docExcerpt, 160).text;
  }
  if (issue.nextWakeAt != null) out.nextWakeAt = issue.nextWakeAt;
  if (!opts.summaryOnly) out.createdAt = issue.createdAt;
  out.updatedAt = issue.updatedAt;
  const bodyMedia = compactMediaRefsForState(issue.body);
  if (!opts.summaryOnly) {
    const body = truncateText(issue.body, opts.bodyMax);
    out.body = body.text;
    if (body.truncated) out.bodyTruncated = true;
    if (issue.actions && issue.actions.length > 0) out.actions = issue.actions;
  } else if (issue.body.length > 0) {
    out.bodyTruncated = true;
  }
  if (bodyMedia) out.media = bodyMedia;
  if (hasProposedDocEdit) out.hasProposedDocEdit = true;
  out.commentCount = totalComments;
  if (omittedCommentCount > 0) out.omittedCommentCount = omittedCommentCount;
  if (!opts.summaryOnly && take === 0 && totalComments > 0) {
    const last = comments[comments.length - 1];
    out.lastCommentAuthor = last.author;
    out.lastCommentAt = last.createdAt;
  } else if (recentSlice.length > 0) {
    out.recentComments = recentSlice.map((c) =>
      compactCommentForState(c, opts.commentBodyMax, opts.receiptMax),
    );
  }
  return out;
};

const compactClosedIssueForState = (issue: Issue) => {
  const out: Record<string, unknown> = {
    id: issue.id,
    number: issue.number,
    title: issue.title,
    status: issue.status,
  };
  if (issue.tagLabel) out.tagLabel = issue.tagLabel;
  if (issue.parentIssueId) out.parentIssueId = issue.parentIssueId;
  if (issue.closedAt != null) out.closedAt = issue.closedAt;
  const commentCount = issue.comments?.length ?? 0;
  if (commentCount > 0) out.commentCount = commentCount;
  if (issue.closureReceipt) {
    out.closureReceipt = truncateText(issue.closureReceipt, 160).text;
  }
  return out;
};

const compactEventForState = (event: LedgerEvent) => {
  const out: Record<string, unknown> = {
    id: event.id,
    timestamp: event.timestamp,
    actor: event.actor,
    action: event.action,
    summary: truncateText(event.summary, 160).text,
  };
  if (event.targetType) out.targetType = event.targetType;
  if (event.targetId) out.targetId = event.targetId;
  return out;
};

const compactBurnWindowForState = (w: UsageBurnWindow) => ({
  turns: w.turns,
  uncachedTokens: w.uncachedTokens,
  cachedTokens: w.cachedTokens,
  totalTokens: w.totalTokens,
  ...(w.costUsd != null ? { costUsd: w.costUsd } : {}),
  ...(w.turns > 0
    ? { avgUncachedTokensPerTurn: w.avgUncachedTokensPerTurn }
    : {}),
  ...(w.turns > 0 && w.uncachedTokensPerHour !== undefined
    ? { uncachedTokensPerHour: w.uncachedTokensPerHour }
    : {}),
  ...(w.turns > 0 && w.uncachedTokensPerDay !== undefined
    ? { uncachedTokensPerDay: w.uncachedTokensPerDay }
    : {}),
});

const compactUsageForState = (usage: ProjectUsageCompact) => ({
  last1h: compactBurnWindowForState(usage.last1h),
  last24h: compactBurnWindowForState(usage.last24h),
  last7d: compactBurnWindowForState(usage.last7d),
  allTime: compactBurnWindowForState(usage.allTime),
  lastTurnAt: usage.lastTurnAt,
});

const buildDocSummaryForState = (
  latest: DocVersion | null,
  opts: {
    includeDocument: boolean;
    includeFullDocument: boolean;
    inlineMaxChars: number;
    excerptMaxChars: number;
  },
) => {
  if (!latest) return null;
  const graph = parseDocGraph(latest.content);
  const pages = graph.pages
    .filter((p) => p.title.length > 0 || p.rawMarkdown.length > 0)
    .map((p) => ({
      id: p.id,
      title: p.title || "Overview",
      isHome: p.isHome,
      chars: p.rawMarkdown.length,
      widgetCount: p.widgetCount,
      ...(p.modelCount ? { modelCount: p.modelCount } : {}),
    }));

  const base: Record<string, unknown> = {
    id: latest.id,
    version: latest.version,
    commitMessage: latest.commitMessage,
    author: latest.author,
    createdAt: latest.createdAt,
    charCount: latest.content.length,
    pages,
  };
  if (latest.reason) base.reason = latest.reason;
  if (latest.issueNumber != null) base.issueNumber = latest.issueNumber;

  if (!opts.includeDocument) {
    base.omitted = true;
    return base;
  }

  if (opts.includeFullDocument || latest.content.length <= opts.inlineMaxChars) {
    base.content = latest.content;
    return base;
  }

  const collapsedWidgets = collapseDocumentWidgets(latest.content);
  const collapsed = collapseDocumentModels(collapsedWidgets.content);
  if (collapsedWidgets.widgetCount > 0) {
    base.widgetsCollapsed = true;
  }
  if (collapsed.modelCount > 0) {
    base.modelsCollapsed = true;
  }
  if (collapsedWidgets.widgetCount > 0 || collapsed.modelCount > 0) {
    if (collapsed.content.length <= opts.inlineMaxChars) {
      base.proseContent = collapsed.content;
      return base;
    }
  }

  const excerpt = truncateText(collapsed.content, opts.excerptMaxChars);
  base.excerpt = excerpt.text;
  base.truncated = true;
  return base;
};

export interface BuildProjectStateInput {
  project: Project;
  members: ProjectMember[];
  vaultSecrets: VaultSecret[];
  latest: DocVersion | null;
  previous: DocVersion | null;
  issues: Issue[];
  events: LedgerEvent[];
  locks?: ProjectLock[];
  webhooks?: ProjectWebhook[];
  schedules?: ProjectSchedule[];
  wakeEvents?: WakeEvent[];
  brokenGraphs?: BrokenGraphSummary[];
  models?: ModelSummary[];
  widgetMetrics?: WidgetMetricSummary[];
  sharedFiles?: SharedFile[];
  pendingChats?: PendingProjectChatSummary[];
  usage?: ProjectUsageCompact | null;
  options?: ReadProjectStateOptions;
}

export const buildCompactProjectState = (input: BuildProjectStateInput) => {
  const opts = input.options ?? {};
  const includeFullDocument = opts.includeFullDocument === true;
  const includeDocument = opts.includeDocument !== false;
  const requestedCommentsPerIssue = clampInt(opts.commentsPerIssue, 2, 0, 20);
  const requestedClosedLimit = clampInt(opts.closedIssuesLimit, 8, 0, 25);
  const requestedEventsLimit = clampInt(opts.eventsLimit, 12, 0, 50);

  const openIssuesRaw = input.issues.filter((i) => i.status === "open");
  const closedIssuesRaw = input.issues.filter((i) => i.status !== "open");

  const assemble = (cfg: {
    inlineDocMaxChars: number;
    excerptMaxChars: number;
    diffMaxChars: number;
    commentsPerIssue: number;
    issueBodyMax: number;
    commentBodyMax: number;
    receiptMax: number;
    closedLimit: number;
    eventsLimit: number;
    sharedFileMaxChars: number;
    metricsLimit: number;
    includeMetricLines: boolean;
    includeMetricSubtitle: boolean;
    summaryOnlyIssues?: boolean;
  }) => {
    const latestDocument = buildDocSummaryForState(input.latest, {
      includeDocument,
      includeFullDocument,
      inlineMaxChars: cfg.inlineDocMaxChars,
      excerptMaxChars: cfg.excerptMaxChars,
    });

    const diffFromPrevious =
      input.latest && input.previous
        ? formatUnifiedDiff(input.previous.content, input.latest.content, {
            context: 2,
            maxChars: cfg.diffMaxChars,
          })
        : null;

    const openIssues = openIssuesRaw.map((issue) =>
      compactOpenIssueForState(issue, {
        commentsPerIssue: cfg.commentsPerIssue,
        bodyMax: cfg.issueBodyMax,
        commentBodyMax: cfg.commentBodyMax,
        receiptMax: cfg.receiptMax,
        summaryOnly: cfg.summaryOnlyIssues,
      }),
    );

    const recentlyClosedIssues = closedIssuesRaw
      .slice(0, cfg.closedLimit)
      .map(compactClosedIssueForState);

    const recentEvents = input.events
      .slice(0, cfg.eventsLimit)
      .map(compactEventForState);

    const hasTruncatedDoc = Boolean(
      latestDocument &&
        (latestDocument.truncated ||
          latestDocument.omitted ||
          latestDocument.widgetsCollapsed ||
          latestDocument.modelsCollapsed),
    );
    const hasOmittedCommentsOrProposals = openIssues.some(
      (i) =>
        Boolean(i.omittedCommentCount) ||
        Boolean(i.hasProposedDocEdit) ||
        Boolean(i.bodyTruncated),
    );

    const allMetrics = input.widgetMetrics ?? [];
    const metricAnomalies = allMetrics
      .filter((m) => m.anomalies && m.anomalies.length > 0)
      .slice(0, 6)
      .map((m) => ({
        title: m.title,
        page: m.page,
        ...(m.isHome ? { isHome: true } : {}),
        value: m.value,
        ...(m.delta ? { delta: m.delta } : {}),
        anomalies: m.anomalies!.map((a) => a.summary),
        ...(m.fetchedAt ? { fetchedAt: m.fetchedAt } : {}),
      }));

    const homeMetricsRaw = allMetrics.filter((m) => m.isHome);
    const compactMetrics =
      cfg.metricsLimit > 0 && homeMetricsRaw.length > 0
        ? homeMetricsRaw.slice(0, cfg.metricsLimit).map((m) => {
            const entry: Record<string, unknown> = {
              title: m.title,
              value: m.value,
            };
            if (m.delta) entry.delta = m.delta;
            if (cfg.includeMetricSubtitle && m.subtitle) {
              entry.subtitle = truncateText(m.subtitle, 100).text;
            }
            if (cfg.includeMetricLines && m.lines && m.lines.length > 0) {
              entry.lines = m.lines;
            }
            if (m.fetchedAt) entry.fetchedAt = m.fetchedAt;
            return entry;
          })
        : [];

    const payload: Record<string, unknown> = {
      project: {
        id: input.project.id,
        slug: input.project.slug,
        name: input.project.name,
        ownerEmail: input.project.ownerEmail,
        members: input.members.map((m) => ({ email: m.email, role: m.role })),
        status: input.project.status,
        maxOpenIssues: input.project.maxOpenIssues,
        maxHumanIssues: input.project.maxHumanIssues,
      },
      latestDocument,
      diffFromPrevious,
      ...(input.sharedFiles && input.sharedFiles.length > 0
        ? {
            sharedFiles: input.sharedFiles.map((f) => {
              const content = includeFullDocument
                ? { text: f.content, truncated: false }
                : truncateText(f.content, cfg.sharedFileMaxChars);
              return {
                id: f.id,
                title: f.title,
                slug: f.slug,
                version: f.version,
                updatedAt: f.updatedAt,
                content: content.text,
                ...(content.truncated
                  ? { truncated: true, charCount: f.content.length }
                  : {}),
              };
            }),
          }
        : {}),
      vaultSecrets: input.vaultSecrets.map((s) => ({
        name: s.name,
        hosts: s.hosts,
        hint: s.hint,
      })),
      ...(input.locks ? { activeLocks: input.locks } : {}),
      ...(input.webhooks
        ? {
            webhooks: input.webhooks.map((w) => ({
              id: w.id,
              name: w.name,
              tokenPrefix: w.tokenPrefix,
              secretName: w.secretName,
              signatureHeader: w.signatureHeader,
              hasFilter: Boolean(w.filterCode),
              hasDecisionPrompt: Boolean(w.decisionPrompt),
              ...(w.decisionPrompt
                ? {
                    decisionPrompt: truncateText(w.decisionPrompt, 300).text,
                    decisionThreshold: w.decisionThreshold ?? 0.65,
                  }
                : {}),
              lastTriggeredAt: w.lastTriggeredAt,
              triggerCount: w.triggerCount,
            })),
          }
        : {}),
      ...(input.schedules
        ? {
            schedules: input.schedules.map((s) => ({
              id: s.id,
              name: s.name,
              prompt: s.prompt,
              intervalMinutes: s.intervalMinutes,
              ...(s.intervalMinutes <= 0 ? { oneShot: true } : {}),
              nextRunAt: s.nextRunAt,
              lastRunAt: s.lastRunAt,
              enabled: s.enabled,
            })),
          }
        : {}),
      ...(input.wakeEvents ? { recentWakeEvents: input.wakeEvents } : {}),
      ...(input.brokenGraphs && input.brokenGraphs.length > 0
        ? { brokenGraphs: input.brokenGraphs }
        : {}),
      ...(metricAnomalies.length > 0 ? { metricAnomalies } : {}),
      ...(compactMetrics.length > 0 ? { metrics: compactMetrics } : {}),
      ...(input.models && input.models.length > 0
        ? { models: input.models }
        : {}),
      ...(input.pendingChats && input.pendingChats.length > 0
        ? {
            pendingChats: input.pendingChats.map((chat) => ({
              userEmail: chat.userEmail,
              messageCount: chat.messageCount,
              latestMessageAt: chat.latestMessageAt,
              recentMessages: chat.recentMessages.slice(-4).map((m) => ({
                id: m.id,
                authorType: m.authorType,
                authorName: m.authorName,
                body: truncateText(m.body, 500).text,
                createdAt: m.createdAt,
              })),
            })),
          }
        : {}),
      ...(input.usage ? { usage: compactUsageForState(input.usage) } : {}),
      openIssueCount: openIssuesRaw.length,
      openIssues,
      totalClosedIssues: closedIssuesRaw.length,
      recentlyClosedIssues,
      recentEvents,
    };

    if (hasTruncatedDoc || hasOmittedCommentsOrProposals) {
      payload.readMoreHint =
        "Use read_document(projectId, page?) to inspect full raw document/widget code (required before editing when widgetsCollapsed or truncated is true), and read_issue(projectId, issueNumber) for full comment history or proposedDocEdit diffs.";
    }

    return payload;
  };

  const stages = [
    {
      inlineDocMaxChars: INLINE_DOC_MAX_CHARS,
      excerptMaxChars: 2_200,
      diffMaxChars: 1_800,
      commentsPerIssue: requestedCommentsPerIssue,
      issueBodyMax: 420,
      commentBodyMax: 280,
      receiptMax: 140,
      closedLimit: requestedClosedLimit,
      eventsLimit: requestedEventsLimit,
      sharedFileMaxChars: 4_000,
      metricsLimit: 8,
      includeMetricLines: true,
      includeMetricSubtitle: true,
    },
    {
      inlineDocMaxChars: INLINE_DOC_MAX_CHARS,
      excerptMaxChars: 1_800,
      diffMaxChars: 900,
      commentsPerIssue: Math.min(requestedCommentsPerIssue, 1),
      issueBodyMax: 300,
      commentBodyMax: 200,
      receiptMax: 120,
      closedLimit: Math.min(requestedClosedLimit, 4),
      eventsLimit: Math.min(requestedEventsLimit, 6),
      sharedFileMaxChars: 2_000,
      metricsLimit: 6,
      includeMetricLines: true,
      includeMetricSubtitle: false,
    },
    {
      inlineDocMaxChars: 9_000,
      excerptMaxChars: 1_400,
      diffMaxChars: 600,
      commentsPerIssue: 0,
      issueBodyMax: 200,
      commentBodyMax: 160,
      receiptMax: 100,
      closedLimit: Math.min(requestedClosedLimit, 2),
      eventsLimit: Math.min(requestedEventsLimit, 4),
      sharedFileMaxChars: 1_200,
      metricsLimit: 6,
      includeMetricLines: false,
      includeMetricSubtitle: false,
    },
    {
      inlineDocMaxChars: 3_500,
      excerptMaxChars: 900,
      diffMaxChars: 500,
      commentsPerIssue: 0,
      issueBodyMax: 160,
      commentBodyMax: 120,
      receiptMax: 80,
      closedLimit: 0,
      eventsLimit: 0,
      sharedFileMaxChars: 800,
      metricsLimit: 6,
      includeMetricLines: false,
      includeMetricSubtitle: false,
    },
    {
      inlineDocMaxChars: 1_000,
      excerptMaxChars: 400,
      diffMaxChars: 400,
      commentsPerIssue: 0,
      issueBodyMax: 120,
      commentBodyMax: 120,
      receiptMax: 80,
      closedLimit: 0,
      eventsLimit: 0,
      sharedFileMaxChars: 400,
      metricsLimit: 4,
      includeMetricLines: false,
      includeMetricSubtitle: false,
    },
    {
      inlineDocMaxChars: 0,
      excerptMaxChars: 240,
      diffMaxChars: 300,
      commentsPerIssue: 0,
      issueBodyMax: 0,
      commentBodyMax: 0,
      receiptMax: 0,
      closedLimit: 0,
      eventsLimit: 0,
      sharedFileMaxChars: 240,
      metricsLimit: 4,
      includeMetricLines: false,
      includeMetricSubtitle: false,
      summaryOnlyIssues: true,
    },
  ];

  // If caller explicitly opted into includeFullDocument, honor stage 0 directly.
  if (includeFullDocument) {
    return assemble(stages[0]);
  }

  let best = assemble(stages[0]);
  if (JSON.stringify(best, null, 2).length <= DEFAULT_STATE_MAX_PRETTY_CHARS) {
    return best;
  }

  for (let i = 1; i < stages.length; i++) {
    best = assemble(stages[i]);
    if (JSON.stringify(best, null, 2).length <= DEFAULT_STATE_MAX_PRETTY_CHARS) {
      return best;
    }
  }
  return best;
};

export const buildDocumentReadResult = (
  doc: DocVersion,
  options?: ReadDocumentOptions,
) => {
  const graph = parseDocGraph(doc.content);
  const pages = graph.pages
    .filter((p) => p.title.length > 0 || p.rawMarkdown.length > 0)
    .map((p) => ({
      id: p.id,
      title: p.title || "Overview",
      isHome: p.isHome,
      chars: p.rawMarkdown.length,
      widgetCount: p.widgetCount,
      ...(p.modelCount ? { modelCount: p.modelCount } : {}),
    }));

  const requestedPage = options?.page?.trim();
  if (requestedPage) {
    const q = requestedPage.toLowerCase();
    const matched =
      graph.pages.find(
        (p) => p.id.toLowerCase() === q || p.title.toLowerCase() === q,
      ) ??
      graph.pages.find(
        (p) =>
          p.title.toLowerCase().includes(q) || p.id.toLowerCase().includes(q),
      );
    if (!matched) {
      return {
        error: `Page "${requestedPage}" not found in doc@v${doc.version}`,
        version: doc.version,
        availablePages: pages,
      };
    }
    const offset = clampInt(options?.offset, 0, 0, matched.rawMarkdown.length);
    const limit = clampInt(
      options?.limit,
      DEFAULT_DOC_READ_LIMIT,
      500,
      MAX_DOC_READ_LIMIT,
    );
    const slice = matched.rawMarkdown.slice(offset, offset + limit);
    const hasMore = offset + slice.length < matched.rawMarkdown.length;
    return {
      version: doc.version,
      commitMessage: doc.commitMessage,
      author: doc.author,
      createdAt: doc.createdAt,
      page: {
        id: matched.id,
        title: matched.title || "Overview",
        totalChars: matched.rawMarkdown.length,
        offset,
        limit,
        hasMore,
        ...(hasMore ? { nextOffset: offset + slice.length } : {}),
        content: slice,
      },
      availablePages: pages,
    };
  }

  const offset = clampInt(options?.offset, 0, 0, doc.content.length);
  const limit = clampInt(
    options?.limit,
    DEFAULT_DOC_READ_LIMIT,
    500,
    MAX_DOC_READ_LIMIT,
  );
  const slice = doc.content.slice(offset, offset + limit);
  const hasMore = offset + slice.length < doc.content.length;

  return {
    document: {
      id: doc.id,
      version: doc.version,
      commitMessage: doc.commitMessage,
      author: doc.author,
      reason: doc.reason,
      issueNumber: doc.issueNumber,
      createdAt: doc.createdAt,
      totalChars: doc.content.length,
      offset,
      limit,
      hasMore,
      ...(hasMore ? { nextOffset: offset + slice.length } : {}),
      content: slice,
    },
    pages,
  };
};

export const buildIssueDetailResult = (
  issue: Issue,
  latestDocContent: string | null,
  options?: ReadIssueOptions,
) => {
  const comments = issue.comments ?? [];
  const totalComments = comments.length;
  const commentLimit = clampInt(options?.commentLimit, 15, 1, 50);
  const hasExplicitOffset =
    options?.commentOffset !== undefined && options?.commentOffset !== null;
  const commentOffset = hasExplicitOffset
    ? clampInt(options?.commentOffset, 0, 0, totalComments)
    : Math.max(0, totalComments - commentLimit);

  const includeProposedDocEdit = options?.includeProposedDocEdit === true;
  const pageComments = comments.slice(
    commentOffset,
    commentOffset + commentLimit,
  );

  const latestProposalSource = resolveLatestProposedDocEdit(issue);

  const latestProposedDocEditDiff =
    latestProposalSource && latestDocContent != null
      ? formatCompactDiffItems(
          computeProposedDocDiff(
            latestDocContent,
            latestProposalSource.text,
            issue.docExcerpt,
            null,
            2,
          ).items,
          3_000,
        )
      : null;

  const formattedComments = pageComments.map((c) => {
    const media = compactMediaRefsForState(c.body);
    const out: Record<string, unknown> = {
      id: c.id,
      author: c.author,
      createdAt: c.createdAt,
      body: c.body,
    };
    if (media) out.media = media;
    if (c.receipt) out.receipt = c.receipt;
    if (c.actions && c.actions.length > 0) out.actions = c.actions;
    if (c.vaultRequests && c.vaultRequests.length > 0) {
      out.vaultRequests = c.vaultRequests;
    }
    if (c.proposedDocEdit) {
      out.hasProposedDocEdit = true;
      out.proposedDocEditChars = c.proposedDocEdit.length;
      if (
        includeProposedDocEdit &&
        latestProposalSource?.source === `comment:${c.id}`
      ) {
        out.proposedDocEdit = c.proposedDocEdit;
      }
    }
    return out;
  });

  const issueBodyMedia = compactMediaRefsForState(issue.body);
  const issueObj: Record<string, unknown> = {
    id: issue.id,
    number: issue.number,
    title: issue.title,
    status: issue.status,
    kind: issue.kind,
    tagLabel: issue.tagLabel,
    tagColor: issue.tagColor,
    assigneeType: issue.assigneeType,
    assigneeLabel: issue.assigneeLabel,
    parentIssueId: issue.parentIssueId,
    docExcerpt: issue.docExcerpt,
    actions: issue.actions,
    ...(issue.vaultRequests && issue.vaultRequests.length > 0
      ? { vaultRequests: issue.vaultRequests }
      : {}),
    closureReceipt: issue.closureReceipt,
    nextWakeAt: issue.nextWakeAt,
    createdAt: issue.createdAt,
    updatedAt: issue.updatedAt,
    closedAt: issue.closedAt,
    body: issue.body,
    ...(issueBodyMedia ? { media: issueBodyMedia } : {}),
    hasProposedDocEdit: Boolean(latestProposalSource),
  };

  if (latestProposalSource) {
    issueObj.latestProposedDocEditSource = latestProposalSource.source;
    issueObj.latestProposedDocEditChars = latestProposalSource.text.length;
    if (latestProposedDocEditDiff) {
      issueObj.latestProposedDocEditDiff = latestProposedDocEditDiff;
    }
    if (includeProposedDocEdit && latestProposalSource.source === "issue") {
      issueObj.proposedDocEdit = latestProposalSource.text;
    }
  }

  return {
    issue: issueObj,
    totalComments,
    commentOffset,
    commentLimit,
    hasEarlierComments: commentOffset > 0,
    hasMoreComments: commentOffset + formattedComments.length < totalComments,
    comments: formattedComments,
  };
};

export const compactIssueMutationReceipt = (issue: Issue) => ({
  id: issue.id,
  number: issue.number,
  title: issue.title,
  status: issue.status,
  kind: issue.kind,
  tagLabel: issue.tagLabel,
  tagColor: issue.tagColor,
  assigneeType: issue.assigneeType,
  assigneeLabel: issue.assigneeLabel,
  parentIssueId: issue.parentIssueId,
  nextWakeAt: issue.nextWakeAt,
  commentCount: issue.comments?.length ?? 0,
  hasProposedDocEdit: Boolean(resolveLatestProposedDocEdit(issue)),
  createdAt: issue.createdAt,
  updatedAt: issue.updatedAt,
});
