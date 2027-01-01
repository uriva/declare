export type ProjectStatus = "active" | "paused" | "killed";
export type ProjectMemberRole = "admin" | "member";

export interface ProjectMember {
  projectId: string;
  email: string;
  role: ProjectMemberRole;
  invitedBy: string | null;
  createdAt: number;
}

export type IssueKind =
  | "goal_blocker"
  | "rule_violation"
  | "goal_too_far"
  | "goal_unobservable"
  | "goal_impossible"
  | "permission"
  | "underspecified"
  | "kill_proposal"
  | "experiment";

export interface ExperimentBaseline {
  widget?: string | null;
  value: string | number;
  numericValue?: number | null;
  capturedAt: number;
}

export type ExperimentBlastRadius = "auto" | "gated";
export type ExperimentVerdict = "running" | "scale" | "pivot" | "kill";

export interface ExperimentSpec {
  hypothesis: string;
  lever: string;
  bottleneckRef?: string | null;
  blastRadius: ExperimentBlastRadius;
  cheapestTest: string;
  baseline?: ExperimentBaseline | null;
  winCriteria: string;
  killCriteria: string;
  evalAt: number;
  verdict: ExperimentVerdict;
  learning?: string | null;
  verdictAt?: number | null;
}

export type IssueStatus = "open" | "closed" | "overridden";
export type AssigneeType = "human" | "bot";

export interface Project {
  id: string;
  slug: string;
  name: string;
  ownerEmail: string;
  coordinatorEmail?: string | null;
  status: ProjectStatus;
  repoSlug: string | null;
  githubWebhookSecret: string;
  claireBotId: string | null;
  claireChatLink: string | null;
  claireConversationsLink: string | null;
  claireViewChatGroupId: string | null;
  maxOpenIssues: number;
  maxHumanIssues: number;
  createdAt: number;
  updatedAt: number;
}

export interface DocVersion {
  id: string;
  projectId: string;
  version: number;
  content: string;
  commitMessage: string;
  author: string;
  reason: string | null;
  issueNumber: number | null;
  createdAt: number;
}

export interface IssueAction {
  label: string;
  reply: string;
  style?: "primary" | "default";
  reassignToClaire?: boolean;
}

export interface IssueVaultSecretRequest {
  kind: "secret";
  name: string;
  hosts: string[];
  description?: string;
  optional?: boolean;
}

export interface IssueVaultHostUpdateRequest {
  kind: "hosts";
  secretName: string;
  addHosts: string[];
  description?: string;
}

export type OAuthTokenAuthMethod = "auto" | "basic" | "body" | "none";

export interface IssueVaultOAuthRequest {
  kind: "oauth";
  name: string;
  provider?: string;
  label?: string;
  authorizeUrl: string;
  tokenUrl: string;
  scopes: string[];
  hosts: string[];
  clientId?: string;
  requireClientSecret?: boolean;
  usePkce?: boolean;
  tokenAuthMethod?: OAuthTokenAuthMethod;
  extraAuthParams?: Record<string, string>;
  description?: string;
}

export type IssueVaultRequest =
  | IssueVaultSecretRequest
  | IssueVaultHostUpdateRequest
  | IssueVaultOAuthRequest;

export interface TurnUsageBrief {
  model: string | null;
  harness: string;
  uncachedTokens: number;
  cachedTokens: number;
  totalTokens: number;
  costUsd: number | null;
}

export interface IssueUsageSummary {
  turns: number;
  uncachedTokens: number;
  cachedTokens: number;
  totalTokens: number;
  costUsd: number | null;
  estimated: boolean;
  models: string[];
}

export interface IssueComment {
  id: string;
  issueId: string;
  projectId: string;
  author: string;
  body: string;
  receipt: string | null;
  proposedDocEdit: string | null;
  actions?: IssueAction[] | null;
  vaultRequests?: IssueVaultRequest[] | null;
  model?: string | null;
  turnId?: string | null;
  turnUsage?: TurnUsageBrief | null;
  createdAt: number;
}

export interface Issue {
  id: string;
  projectId: string;
  number: number;
  title: string;
  body: string;
  kind: IssueKind;
  tagLabel?: string | null;
  tagColor?: string | null;
  status: IssueStatus;
  assigneeType: AssigneeType;
  assigneeLabel: string;
  subscribers?: string[];
  workerBotId: string | null;
  workerConversationsLink: string | null;
  parentIssueId: string | null;
  docExcerpt: string | null;
  proposedDocEdit: string | null;
  actions?: IssueAction[] | null;
  vaultRequests?: IssueVaultRequest[] | null;
  closureReceipt: string | null;
  lastCheckedAt: number | null;
  nextWakeAt: number | null;
  createdAt: number;
  updatedAt: number;
  closedAt: number | null;
  comments?: IssueComment[];
  isUnread?: boolean;
  lastReadAt?: number | null;
  isNotified?: boolean;
  notifiedAt?: number | null;
  notifiedCommentId?: string | null;
  snoozedUntil?: number | null;
  authorModel?: string | null;
  authorTurnId?: string | null;
  openingTurnUsage?: TurnUsageBrief | null;
  usage?: IssueUsageSummary | null;
  experiment?: ExperimentSpec | null;
}

export interface LedgerEvent {
  id: string;
  projectId: string;
  timestamp: number;
  actor: string;
  action: string;
  summary: string;
  targetType: string | null;
  targetId: string | null;
  causeEventId: string | null;
  metadata: Record<string, unknown> | null;
}

export interface ProjectSummary extends Project {
  latestVersion: number;
  openIssuesCount: number;
  humanIssuesCount: number;
  unreadIssuesCount: number;
  viewerRole: ProjectMemberRole;
  canCoordinate?: boolean;
  activeWatcher?: AgentWatcher | null;
  usage24hTokens?: number;
  usage7dTokens?: number;
  usageTotalTokens?: number;
  usage24hUncachedTokens?: number;
  usage7dUncachedTokens?: number;
  usageTotalUncachedTokens?: number;
}

export interface TokenUsageTotals {
  turns: number;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number | null;
}

export interface TokenUsageBucket {
  startAt: number;
  turns: number;
  uncachedTokens: number;
  cachedTokens: number;
  totalTokens: number;
}

export interface ModelUsageBreakdown extends TokenUsageTotals {
  model: string;
  harness: string;
}

export interface ProjectUsageSummary {
  last24h: TokenUsageTotals;
  last7d: TokenUsageTotals;
  allTime: TokenUsageTotals;
  byModel: ModelUsageBreakdown[];
  lastTurnAt: number | null;
  hourly24h?: TokenUsageBucket[];
  daily14d?: TokenUsageBucket[];
}

export interface UsageTurnEntry {
  id: string;
  harness: string;
  model: string | null;
  threadId: string | null;
  turnId?: string | null;
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  uncachedTokens: number;
  cachedTokens: number;
  totalTokens: number;
  costUsd: number | null;
  durationMs: number | null;
  subagentCount: number;
  createdAt: number;
}

export interface UsageBurnWindow {
  turns: number;
  uncachedTokens: number;
  cachedTokens: number;
  totalTokens: number;
  costUsd: number | null;
  avgUncachedTokensPerTurn: number;
  uncachedTokensPerHour?: number;
  uncachedTokensPerDay?: number;
}

export interface ProjectUsageCompact {
  last1h: UsageBurnWindow;
  last24h: UsageBurnWindow;
  last7d: UsageBurnWindow;
  allTime: UsageBurnWindow;
  lastTurnAt: number | null;
}

export interface ProjectUsageWindowSummary {
  since: number | null;
  until: number;
  hours: number | null;
  model: string | null;
  harness: string | null;
  totals: TokenUsageTotals & {
    uncachedTokens: number;
    cachedTokens: number;
    avgUncachedTokensPerTurn: number;
    totalSubagents: number;
    avgDurationMs: number | null;
    uncachedTokensPerHour: number | null;
  };
  byModel: ModelUsageBreakdown[];
}

export interface ProjectUsageQueryResult {
  usage: ProjectUsageSummary;
  burn: ProjectUsageCompact;
  window?: ProjectUsageWindowSummary;
  recentTurns: UsageTurnEntry[];
  totalMatchingTurns: number;
}

export interface AssignedIssueSummary {
  id: string;
  projectId: string;
  projectSlug: string;
  projectName: string;
  number: number;
  title: string;
  kind?: IssueKind;
  tagLabel?: string | null;
  tagColor?: string | null;
  docExcerpt?: string | null;
  createdAt?: number;
  updatedAt: number;
  isUnread: boolean;
  isNotified?: boolean;
  notifiedAt?: number | null;
  notifiedCommentId?: string | null;
  snoozedUntil?: number | null;
  authorModel?: string | null;
  authorTurnId?: string | null;
  openingTurnUsage?: TurnUsageBrief | null;
  usage?: IssueUsageSummary | null;
  experiment?: ExperimentSpec | null;
}

export interface VaultSecretOAuthInfo {
  provider: string | null;
  authorizeUrl: string;
  tokenUrl: string;
  clientId: string;
  scopes: string[];
  tokenAuthMethod: OAuthTokenAuthMethod;
  usePkce: boolean;
  hasRefreshToken: boolean;
  hasClientSecret: boolean;
  expiresAt: number | null;
  lastRefreshedAt: number | null;
  lastRefreshError: string | null;
}

export interface VaultSecret {
  id: string;
  projectId: string;
  name: string;
  hosts: string[];
  /**
   * Optional per-secret agent allowlist.
   * null / undefined = all project agents can use this secret (default).
   * string[] = only the listed agent handles can use this secret.
   */
  allowedAgents?: string[] | null;
  hint: string;
  kind?: "static" | "oauth2";
  oauth?: VaultSecretOAuthInfo | null;
  createdAt: number;
  updatedAt: number;
}

export type VaultAccessLogAction = "vault.proxy" | "vault.proxy_blocked";

export interface VaultAccessLog {
  id: string;
  projectId: string;
  timestamp: number;
  actor: string;
  action: VaultAccessLogAction;
  method: string | null;
  host: string | null;
  path: string | null;
  status: number | null;
  secretsUsed: string[];
  errorCode: string | null;
  summary: string;
  metadata: Record<string, unknown> | null;
}

export interface CrossProjectLiveLine {
  id: string;
  projectId: string;
  projectSlug: string;
  projectName: string;
  issueNumber: number | null;
  issueTitle: string | null;
  agentName: string;
  doingLine: string;
  startedAt: number;
  updatedAt: number;
}

export interface AgentRun {
  id: string;
  projectId: string;
  agentName: string;
  role: "claire" | "worker";
  issueId: string | null;
  issueNumber: number | null;
  status: "running" | "done" | "failed";
  currentStep: string;
  conversationsLink: string | null;
  startedAt: number;
  updatedAt: number;
  finishedAt: number | null;
}

export type MovieHighlightBeatKind =
  | "directive"
  | "swarm"
  | "shipped"
  | "metric"
  | "pivot"
  | "time_jump";

export interface MovieHighlightMetric {
  label: string;
  before?: string | null;
  after: string;
  delta?: string | null;
  goodDirection?: "up" | "down";
}

export interface MovieHighlightBeat {
  id: string;
  kind: MovieHighlightBeatKind;
  timestamp: number;
  dateLabel?: string | null;
  actor?: string | null;
  badge?: string | null;
  headline: string;
  tldr: string;
  tone?: "neutral" | "positive" | "alert" | null;
  metric?: MovieHighlightMetric | null;
  threads?: string[] | null;
  eventIds?: string[] | null;
  issueNumbers?: number[] | null;
  docVersion?: number | null;
}

export interface ProjectMovieHighlights {
  id?: string;
  projectId: string;
  subtitle: string | null;
  beats: MovieHighlightBeat[];
  generatedAt: number;
  sourceVersion: number;
  sourceEventCount: number;
  shareToken?: string | null;
  sharedAt?: number | null;
}

export interface PublicMovieDiffEntry {
  lines: Array<{
    type: "same" | "add" | "remove" | "skip";
    text: string;
    count?: number;
  }>;
  stats: { added: number; removed: number };
}

export interface PublicMoviePayload {
  projectName: string;
  projectSlug: string;
  ownerHandle: string;
  createdAt: number;
  highlights: {
    subtitle: string | null;
    beats: MovieHighlightBeat[];
    generatedAt: number;
    sourceVersion: number;
    sourceEventCount: number;
  };
  pivotDiffs: Record<number, PublicMovieDiffEntry>;
  stats: {
    docEdits: number;
    issuesOpened: number;
    issuesClosed: number;
    openIssuesEnd: number;
    comments: number;
    latestVersion: number;
    firstTimestamp: number;
    lastTimestamp: number;
  };
}

export interface ScheduledWakeup {
  id: string;
  at: number;
  source: "issue" | "task";
  label: string;
  issueNumber?: number | null;
  recurrence?: string | null;
}

export type ApiTokenScope = "agent" | "human";

export interface ApiTokenInfo {
  id: string;
  userEmail: string;
  projectId: string | null;
  agentHandle?: string | null;
  name: string;
  scope: ApiTokenScope;
  tokenPrefix: string;
  lastUsedAt: number | null;
  createdAt: number;
  revokedAt: number | null;
}

export interface AgentMember {
  projectId: string;
  handle: string;
  displayName: string;
  bio: string | null;
  provider: string | null;
  role: AgentRole;
  state: AgentState;
  allowedSecrets: string[] | null;
  eventKinds: string[] | null;
  pushUrl: string | null;
  hasPushSecret: boolean;
  activityText: string | null;
  activityUpdatedAt: number | null;
  issueNumber: number | null;
  lastWakeId: number;
  createdAt: number;
  updatedAt: number;
}

export type EventClaimStatus = "active" | "acked" | "released" | "expired";

export interface EventClaim {
  claimId: string;
  projectId: string;
  agentHandle: string;
  status: EventClaimStatus;
  eventIds: number[];
  maxEventId: number;
  leaseExpiresAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface ClaimedEventsResult {
  claim: EventClaim | null;
  events: WakeEvent[];
  busy?: boolean;
  activeClaimId?: string | null;
}

export interface AckClaimResult {
  claim: EventClaim;
  hasMore: boolean;
}

export type WakeDeliveryMode = "direct" | "claimable" | "broadcast";

export interface WakeEvent {
  id: number;
  projectId: string;
  kind: string;
  actor: string;
  summary: string;
  payload: Record<string, unknown> | null;
  causeEventId: string | null;
  targetAgent?: string | null;
  deliveryMode?: WakeDeliveryMode;
  createdAt: number;
}

export interface ProjectLock {
  projectId: string;
  scope: string;
  owner: string;
  note: string | null;
  acquiredAt: number;
  updatedAt: number;
  expiresAt: number;
}

export interface ProjectWebhook {
  id: string;
  projectId: string;
  name: string;
  tokenPrefix: string;
  filterCode: string | null;
  decisionPrompt?: string | null;
  decisionThreshold?: number | null;
  secretName: string | null;
  signatureHeader: string | null;
  createdBy: string;
  lastTriggeredAt: number | null;
  triggerCount: number;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectSchedule {
  id: string;
  projectId: string;
  name: string;
  prompt: string;
  intervalMinutes: number;
  oneShot?: boolean;
  nextRunAt: number;
  lastRunAt: number | null;
  enabled: boolean;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

export interface AgentWatcher {
  projectId: string;
  watcherId: string;
  label: string;
  connectedAt: number;
  lastSeenAt: number;
}

export interface BillingStatus {
  plan: "free" | "pro";
  planName: string;
  isUnlimited: boolean;
  maxActiveProjects: number | null;
  activeProjectsCount: number;
  allowCollaborators: boolean;
  currentPeriodEnd: number | null;
  subscriptionStatus: string | null;
  hasStripeCustomer: boolean;
  stripeConfigured: boolean;
}

export type MediaKind = "image" | "video" | "audio";

export interface ProjectMedia {
  id: string;
  projectId: string;
  filename: string;
  mimeType: string;
  mediaKind: MediaKind;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  alt: string | null;
  sha256: string;
  createdBy: string;
  createdAt: number;
  url: string;
  markdown: string;
}

export type HighlightKind =
  | "update"
  | "highlight"
  | "lowlight"
  | "fix"
  | "campaign"
  | "thesis"
  | "change"
  | "milestone";

export interface ProjectHighlight {
  id: string;
  projectId: string;
  kind: HighlightKind;
  badge: string | null;
  title: string;
  tldr: string;
  body: string | null;
  author: string;
  issueNumber: number | null;
  docVersion: number | null;
  linkUrl: string | null;
  linkLabel: string | null;
  mediaUrl?: string | null;
  mediaMime?: string | null;
  mediaAlt?: string | null;
  eventId?: string | null;
  eventIds?: string[] | null;
  metric?: MovieHighlightMetric | null;
  createdAt: number;
}

export type HighlightFeedItemType = "highlight";

export interface HighlightFeedItem {
  id: string;
  type: HighlightFeedItemType;
  kind: HighlightKind;
  badge: string;
  projectId: string;
  projectSlug: string;
  projectName: string;
  timestamp: number;
  author: string;
  title: string;
  tldr: string;
  body?: string | null;
  issueNumber?: number | null;
  issueNumbers?: number[] | null;
  docVersion?: number | null;
  eventIds?: string[] | null;
  metric?: MovieHighlightMetric | null;
  threads?: string[] | null;
  linkUrl?: string | null;
  linkLabel?: string | null;
  mediaUrl?: string | null;
  mediaMime?: string | null;
  mediaAlt?: string | null;
  source: "explicit" | "movie";
  canDelete?: boolean;
  highlightId?: string | null;
  seenAt?: number | null;
  isSeen?: boolean;
}

export interface SharedFile {
  id: string;
  ownerEmail: string;
  title: string;
  slug: string;
  content: string;
  version: number;
  projectIds: string[];
  createdAt: number;
  updatedAt: number;
}

export type ChatMessageAuthorType = "human" | "agent";

export interface ChatMessage {
  id: string;
  projectId: string;
  userEmail: string;
  agentHandle?: string;
  authorType: ChatMessageAuthorType;
  authorName: string;
  body: string;
  model?: string | null;
  turnId?: string | null;
  createdAt: number;
}

export interface ProjectChatState {
  messages: ChatMessage[];
  lastReadAt: number | null;
  unreadCount: number;
  agentHandle?: string;
}

export interface PendingProjectChatSummary {
  userEmail: string;
  agentHandle?: string;
  messageCount: number;
  latestMessageAt: number;
  awaitingReply: boolean;
  recentMessages: ChatMessage[];
}

export interface ProjectDetail {
  project: Project;
  viewerRole: ProjectMemberRole;
  members: ProjectMember[];
  versions: DocVersion[];
  issues: Issue[];
  secrets: VaultSecret[];
  runs: AgentRun[];
  locks?: ProjectLock[];
  webhooks?: ProjectWebhook[];
  schedules?: ProjectSchedule[];
  connectedWatchers?: AgentWatcher[];
  events: LedgerEvent[];
  highlights?: ProjectHighlight[];
  highlightReads?: Record<string, number>;
  sharedFiles?: SharedFile[];
  movieHighlights: ProjectMovieHighlights[];
  scheduledWakeups?: ScheduledWakeup[];
  latestWakeEventId?: number;
  usage?: ProjectUsageSummary;
  agents?: ProjectAgent[];
  agentMembers?: AgentMember[];
  boardMessages?: BoardMessage[];
  latestBoardSeq?: number;
  chatMessages?: ChatMessage[];
  chatUnreadCount?: number;
  chatLastReadAt?: number | null;
}

export type AgentRole =
  | "coordinator"
  | "ops"
  | "strategist"
  | "red-teamer"
  | "experimenter"
  | "verifier"
  | "worker";

export type AgentState = "waiting" | "working" | "stopped" | "killed";
export type AgentWakeMode = "mentions" | "all";
export type AgentErrorKind = "quota" | "rate_limit" | "error" | "timeout";
export type AgentControlAction = "none" | "cancel" | "kill" | "switch_model";
export type AgentWorkspaceMode = "inherit" | "share";

export interface ProjectAgent {
  projectId: string;
  name: string;
  role: AgentRole;
  parentName: string | null;
  brief: string | null;
  harness: string | null;
  model: string | null;
  state: AgentState;
  wakeMode: AgentWakeMode;
  lastReadSeq: number;
  lastPostSeq: number;
  lastWakeId: number;
  channels: string[];
  workspaceMode: AgentWorkspaceMode;
  workspaceBranch: string | null;
  workspacePath: string | null;
  activityText: string | null;
  activityUpdatedAt: number | null;
  issueNumber?: number | null;
  lastErrorKind: AgentErrorKind | null;
  lastErrorDetail: string | null;
  quota: Record<string, unknown> | null;
  desiredAction: AgentControlAction;
  desiredModel: string | null;
  controlId: number;
  ackedControlId: number;
  createdAt: number;
  updatedAt: number;
}

export interface BoardMessage {
  projectId: string;
  seq: number;
  channel: string;
  agent: string;
  text: string;
  mentions: string[];
  issueNumber: number | null;
  createdAt: number;
}

export interface ProjectLiveDelta {
  latestEventId: string | null;
  latestEventTimestamp: number;
  latestVersion: number;
  latestBoardSeq: number;
  latestChatAt?: number;
  unreadChatCount?: number;
  watcherOnline: boolean;
  connectedWatchers: AgentWatcher[];
  runs: AgentRun[];
  locks: ProjectLock[];
  agents: ProjectAgent[];
  boardMessages: BoardMessage[];
}

export type BrokenGraphKind = "widget" | "mermaid" | "model";

export interface BrokenGraphSummary {
  kind: BrokenGraphKind;
  title: string | null;
  error: string;
  transient: boolean;
  consecutiveFailures: number;
  firstFailedAt: number;
  lastFailedAt: number;
}

export interface MetricAnomalySignal {
  series: string;
  direction: "spike" | "drop";
  latest: number;
  baseline: number;
  pctChange: number;
  summary: string;
}

export interface WidgetLineSnapshot {
  label: string;
  value: number;
  prev?: number;
  delta?: string;
}

export interface WidgetMetricSummary {
  title: string;
  page: string;
  isHome?: boolean;
  value: string;
  delta?: string | null;
  subtitle?: string | null;
  lines?: WidgetLineSnapshot[];
  fetchedAt?: number;
  anomalies?: MetricAnomalySignal[];
}

export type ModelNodeKind =
  | "goal"
  | "lemma"
  | "live_fact"
  | "verified_fact"
  | "bet"
  | "gap"
  | "constraint"
  | "diagnosis"
  | "alt_path";

export type ModelNodeStatus =
  | "live_verified"
  | "proved"
  | "proved_diagnosis"
  | "open_gap"
  | "untested_bet"
  | "incomplete"
  | "depends_on_bets"
  | "compile_error";

export type ModelSummaryStatus =
  | "on_track"
  | "conditional_on_assumptions"
  | "in_progress"
  | "needs_attention";

export interface ModelDiagnostic {
  severity: "error" | "warning" | "info";
  message: string;
  line?: number | null;
  column?: number | null;
  file?: string | null;
}

export interface ModelNode {
  id: string;
  shortName: string;
  kind: ModelNodeKind;
  title: string;
  detail: string;
  issue: number | null;
  widget: string | null;
  observed: string | null;
  target: string | null;
  risk: "high" | "medium" | "low" | null;
  status: ModelNodeStatus;
  isAxiom: boolean;
  usesSorry: boolean;
  transitiveAxioms: string[];
  children: string[];
  leanType: string;
  leanSource: string;
  openGoal?: string | null;
}

export interface ModelAudit {
  rootId: string | null;
  altRootId: string | null;
  summaryStatus: ModelSummaryStatus;
  rootUsesSorry: boolean;
  openGaps: string[];
  openGapCount: number;
  bets: string[];
  betCount: number;
  diagnoses: string[];
  diagnosisCount: number;
  unregisteredAxioms: string[];
  liveVerifiedCount: number;
  provedCount: number;
  errorCount: number;
  leanToolchain: string;
}

export interface ModelSandboxDefaults {
  liveDays: number;
  liveNewMrr: number;
  planDays: number;
  planNewMrr: number;
  targetMrr: number;
  unitPriceUsd?: number;
}

export interface ModelResult {
  title: string | null;
  summary: string;
  audit: ModelAudit;
  nodes: ModelNode[];
  diagnostics: ModelDiagnostic[];
  boundWidgets: string[];
  factCount: number;
  factsHash: string;
  verifiedAt: number;
  cached: boolean;
  sandboxDefaults?: ModelSandboxDefaults | null;
}

export interface ModelSummary {
  title: string | null;
  summaryStatus: ModelSummaryStatus;
  verifyStatus: "verified" | "error";
  openGaps: Array<{ title: string; issue: number | null; observed: string | null }>;
  untestedAssumptions: Array<{ title: string; risk: "high" | "medium" | "low" | null; issue: number | null }>;
  diagnoses: string[];
  unregisteredAxioms: string[];
  compileErrors: string[];
  verifiedAt: number;
}
