import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  AlertTriangle,
  Camera,
  GitBranch,
  Hash,
  Loader2,
  Send,
  Skull,
  Sparkles,
  Square,
  Users,
} from "lucide-react";
import type {
  AgentState,
  BoardMessage,
  ProjectAgent,
} from "../types";
import {
  formatFullTimestamp,
  formatModelShort,
  formatTimestamp,
  formatUserHandle,
} from "../lib/format";
import { formatRelativeAge } from "../lib/runs";
import { isSafeMediaSrc, parseMediaRef } from "../lib/media";
import { MediaBlock, MediaGalleryProvider } from "./MediaBlock";

export interface SwarmPanelProps {
  projectId: string;
  agents: ProjectAgent[];
  boardMessages: BoardMessage[];
  latestBoardSeq?: number;
  isProjectAdmin?: boolean;
  onControlAgent?: (
    name: string,
    input: { action: "cancel" | "kill" | "switch_model"; model?: string },
  ) => Promise<void>;
  onPostBoardMessage?: (input: {
    text: string;
    channel?: string;
    issueNumber?: number;
  }) => Promise<void>;
  onOpenIssueNumber?: (issueNumber: number) => void;
}

interface ExtractedScreenshot {
  id: string;
  seq: number;
  agent: string;
  channel: string;
  createdAt: number;
  src: string;
  caption: string | null;
}

const STATE_DOT_STYLES: Record<AgentState, string> = {
  working: "bg-emerald-500 animate-pulse",
  waiting: "bg-neutral-400 dark:bg-neutral-500",
  stopped: "bg-amber-500",
  killed: "bg-neutral-300 dark:bg-neutral-700",
};

const STATE_ORDER: Record<AgentState, number> = {
  working: 0,
  waiting: 1,
  stopped: 2,
  killed: 3,
};

const SCREENSHOT_LINE_RE =
  /^\s*screenshot:\s*([^\s|]+)(?:\s*\|\s*(.+?))?\s*$/i;

const resolveScreenshotSrc = (
  rawRef: string,
  projectId: string,
): string | null => {
  const trimmed = rawRef.trim();
  if (!trimmed) return null;
  if (isSafeMediaSrc(trimmed)) return trimmed;
  const mediaRef = parseMediaRef(trimmed);
  if (mediaRef) {
    const ext = mediaRef.ext ? `.${mediaRef.ext}` : "";
    return `/api/projects/${encodeURIComponent(projectId)}/media/${encodeURIComponent(mediaRef.mediaId)}${ext}`;
  }
  return null;
};

const extractScreenshotsFromBoard = (
  messages: readonly BoardMessage[],
  projectId: string,
): ExtractedScreenshot[] => {
  const items: ExtractedScreenshot[] = [];
  for (const msg of messages) {
    const lines = msg.text.split(/\r?\n/);
    let lineIdx = 0;
    for (const line of lines) {
      const m = SCREENSHOT_LINE_RE.exec(line);
      if (!m) continue;
      const src = resolveScreenshotSrc(m[1], projectId);
      if (!src) continue;
      const caption = m[2]?.trim() || null;
      items.push({
        id: `shot-${msg.seq}-${lineIdx++}`,
        seq: msg.seq,
        agent: msg.agent,
        channel: msg.channel,
        createdAt: msg.createdAt,
        src,
        caption,
      });
    }
  }
  return items;
};

const TOKEN_RE = /(@[a-zA-Z0-9_-]+|#\d+\b|\[done\]|\[stall\])/g;

const renderBoardText = (
  text: string,
  existingSeqs: ReadonlySet<number>,
  onJumpToSeq: (seq: number) => void,
): ReactNode => {
  const lines = text.split(/\r?\n/);
  return lines.map((line, lineIdx) => {
    const parts: ReactNode[] = [];
    let lastIdx = 0;
    TOKEN_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = TOKEN_RE.exec(line)) !== null) {
      if (match.index > lastIdx) {
        parts.push(line.slice(lastIdx, match.index));
      }
      const token = match[0];
      const key = `${lineIdx}-${match.index}`;
      if (token.startsWith("@")) {
        const isAll = token.toLowerCase() === "@all";
        parts.push(
          <span
            key={key}
            className={`inline-flex items-center px-1.5 py-0.2 rounded font-mono text-[12px] ${
              isAll
                ? "bg-amber-500/15 text-amber-800 dark:bg-amber-500/20 dark:text-amber-200 font-medium"
                : "bg-neutral-200/80 text-neutral-900 dark:bg-neutral-800 dark:text-neutral-100 font-medium"
            }`}
          >
            {token}
          </span>,
        );
      } else if (token.startsWith("#")) {
        const seqNum = Number(token.slice(1));
        if (existingSeqs.has(seqNum)) {
          parts.push(
            <button
              key={key}
              type="button"
              onClick={() => onJumpToSeq(seqNum)}
              className="inline-flex items-center px-1.5 py-0.2 rounded font-mono text-[11px] bg-neutral-200/75 text-neutral-800 hover:bg-neutral-900 hover:text-white dark:bg-neutral-800 dark:text-neutral-200 dark:hover:bg-white dark:hover:text-[#0a0a0a] transition-colors cursor-pointer"
              title={`Jump to board message #${seqNum}`}
            >
              {token}
            </button>,
          );
        } else {
          parts.push(
            <span
              key={key}
              className="font-mono text-[12px] text-neutral-600 dark:text-neutral-300"
            >
              {token}
            </span>,
          );
        }
      } else if (token === "[done]") {
        parts.push(
          <span
            key={key}
            className="inline-flex items-center px-1.5 py-0.2 rounded font-mono text-[11px] bg-emerald-500/15 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-300 font-medium"
          >
            [done]
          </span>,
        );
      } else if (token === "[stall]") {
        parts.push(
          <span
            key={key}
            className="inline-flex items-center px-1.5 py-0.2 rounded font-mono text-[11px] bg-amber-500/15 text-amber-800 dark:bg-amber-500/20 dark:text-amber-300 font-medium"
          >
            [stall]
          </span>,
        );
      }
      lastIdx = match.index + token.length;
    }
    if (lastIdx < line.length) {
      parts.push(line.slice(lastIdx));
    }
    return (
      <span key={lineIdx} className="block min-h-[1.25em]">
        {parts.length > 0 ? parts : "\u00A0"}
      </span>
    );
  });
};

export const SwarmPanel = ({
  projectId,
  agents,
  boardMessages,
  latestBoardSeq = 0,
  isProjectAdmin = false,
  onControlAgent,
  onPostBoardMessage,
  onOpenIssueNumber,
}: SwarmPanelProps) => {
  const [channelFilter, setChannelFilter] = useState<string>("all");
  const [issueFilter, setIssueFilter] = useState<number | "all">("all");
  const [highlightedSeq, setHighlightedSeq] = useState<number | null>(null);
  const [switchingAgent, setSwitchingAgent] = useState<string | null>(null);
  const [modelDraft, setModelDraft] = useState("");
  const [busyControlKey, setBusyControlKey] = useState<string | null>(null);
  const [controlError, setControlError] = useState<string | null>(null);
  const [showKilled, setShowKilled] = useState(false);

  const [composerText, setComposerText] = useState("");
  const [composerChannel, setComposerChannel] = useState("main");
  const [postingBoard, setPostingBoard] = useState(false);
  const [postError, setPostError] = useState<string | null>(null);

  const [now, setNow] = useState(Date.now);
  const highlightTimerRef = useRef<number | null>(null);

  const hasWorking = agents.some((a) => a.state === "working");
  useEffect(() => {
    if (!hasWorking) return;
    const t = window.setInterval(() => setNow(Date.now()), 5000);
    return () => window.clearInterval(t);
  }, [hasWorking]);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current !== null) {
        window.clearTimeout(highlightTimerRef.current);
      }
    };
  }, []);

  const headSeq = useMemo(() => {
    let maxSeq = latestBoardSeq;
    for (const m of boardMessages) {
      if (m.seq > maxSeq) maxSeq = m.seq;
    }
    return maxSeq;
  }, [boardMessages, latestBoardSeq]);

  const sortedAgents = useMemo(() => {
    return [...agents].sort((a, b) => {
      if (a.role === "coordinator" && b.role !== "coordinator") return -1;
      if (b.role === "coordinator" && a.role !== "coordinator") return 1;
      const stateDiff = STATE_ORDER[a.state] - STATE_ORDER[b.state];
      if (stateDiff !== 0) return stateDiff;
      return b.updatedAt - a.updatedAt;
    });
  }, [agents]);

  const liveAgents = useMemo(
    () => sortedAgents.filter((a) => a.state !== "killed"),
    [sortedAgents],
  );
  const killedAgents = useMemo(
    () => sortedAgents.filter((a) => a.state === "killed"),
    [sortedAgents],
  );

  const channels = useMemo(() => {
    const set = new Set<string>();
    for (const m of boardMessages) {
      if (m.channel) set.add(m.channel);
    }
    return Array.from(set).sort((a, b) =>
      a === "main" ? -1 : b === "main" ? 1 : a.localeCompare(b),
    );
  }, [boardMessages]);

  const issueNumbers = useMemo(() => {
    const set = new Set<number>();
    for (const m of boardMessages) {
      if (typeof m.issueNumber === "number" && m.issueNumber > 0) {
        set.add(m.issueNumber);
      }
    }
    return Array.from(set).sort((a, b) => b - a);
  }, [boardMessages]);

  const existingSeqs = useMemo(
    () => new Set(boardMessages.map((m) => m.seq)),
    [boardMessages],
  );

  const filteredMessages = useMemo(() => {
    return boardMessages.filter((m) => {
      if (channelFilter !== "all" && m.channel !== channelFilter) return false;
      if (issueFilter !== "all" && m.issueNumber !== issueFilter) return false;
      return true;
    });
  }, [boardMessages, channelFilter, issueFilter]);

  const screenshots = useMemo(
    () => extractScreenshotsFromBoard(filteredMessages, projectId),
    [filteredMessages, projectId],
  );

  const jumpToSeq = (seq: number) => {
    if (channelFilter !== "all" || issueFilter !== "all") {
      const inFiltered = filteredMessages.some((m) => m.seq === seq);
      if (!inFiltered) {
        setChannelFilter("all");
        setIssueFilter("all");
      }
    }
    setHighlightedSeq(seq);
    window.requestAnimationFrame(() => {
      const el = document.getElementById(`board-seq-${seq}`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    if (highlightTimerRef.current !== null) {
      window.clearTimeout(highlightTimerRef.current);
    }
    highlightTimerRef.current = window.setTimeout(() => {
      setHighlightedSeq((cur) => (cur === seq ? null : cur));
    }, 2400);
  };

  const runControl = async (
    name: string,
    input: { action: "cancel" | "kill" | "switch_model"; model?: string },
  ) => {
    if (!onControlAgent || busyControlKey) return;
    setControlError(null);
    setBusyControlKey(`${name}:${input.action}`);
    try {
      await onControlAgent(name, input);
      if (input.action === "switch_model") {
        setSwitchingAgent(null);
        setModelDraft("");
      }
    } catch (err) {
      setControlError(
        err instanceof Error ? err.message : "Could not send agent control",
      );
    } finally {
      setBusyControlKey(null);
    }
  };

  const handlePostBoard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onPostBoardMessage || postingBoard) return;
    const trimmed = composerText.trim();
    if (!trimmed) return;
    setPostingBoard(true);
    setPostError(null);
    try {
      await onPostBoardMessage({
        text: trimmed,
        channel: composerChannel.trim() || "main",
        issueNumber: issueFilter === "all" ? undefined : issueFilter,
      });
      setComposerText("");
    } catch (err) {
      setPostError(
        err instanceof Error ? err.message : "Failed to post to board",
      );
    } finally {
      setPostingBoard(false);
    }
  };

  const renderAgentCard = (agent: ProjectAgent) => {
    const isWorking = agent.state === "working";
    const isKilled = agent.state === "killed";
    const isQuotaError = agent.lastErrorKind === "quota";
    const hasError = Boolean(agent.lastErrorKind);
    const unreadCount = isKilled
      ? 0
      : Math.max(0, headSeq - (agent.lastReadSeq || 0));
    const hasPendingControl =
      agent.controlId > agent.ackedControlId && agent.desiredAction !== "none";
    const isSwitchingThis = switchingAgent === agent.name;
    const isBusy = busyControlKey?.startsWith(`${agent.name}:`) ?? false;

    return (
      <div
        key={agent.name}
        className={`rounded-2xl border p-3.5 sm:p-4 space-y-2.5 transition-colors ${
          isQuotaError
            ? "border-amber-300/90 dark:border-amber-700/70 bg-amber-50/40 dark:bg-amber-950/15"
            : isWorking
              ? "border-neutral-300 dark:border-neutral-700 bg-white dark:bg-[#121212]"
              : isKilled
                ? "border-neutral-100 dark:border-neutral-800/60 bg-neutral-50/40 dark:bg-[#0d0d0d] opacity-65"
                : "border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#0f0f0f]"
        }`}
      >
        <div className="flex items-start justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            <span
              aria-hidden="true"
              className={`w-2 h-2 rounded-full shrink-0 ${STATE_DOT_STYLES[agent.state]}`}
            />
            <span className="font-mono text-sm font-medium text-neutral-950 dark:text-white truncate">
              {formatUserHandle(agent.name)}
            </span>
            {agent.role === "coordinator" ? (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono leading-none bg-neutral-900 text-white dark:bg-white dark:text-[#0a0a0a]">
                coordinator
              </span>
            ) : agent.role && agent.role !== "worker" ? (
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono leading-none bg-neutral-200/75 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300">
                {agent.role}
              </span>
            ) : null}
            <span className="text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
              {agent.state}
            </span>
            {isWorking && agent.issueNumber != null && (
              onOpenIssueNumber ? (
                <button
                  type="button"
                  onClick={() => onOpenIssueNumber(agent.issueNumber!)}
                  className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono leading-none bg-neutral-200/80 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-[#0a0a0a] transition-colors cursor-pointer"
                >
                  #{agent.issueNumber}
                </button>
              ) : (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] font-mono leading-none bg-neutral-200/80 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200">
                  #{agent.issueNumber}
                </span>
              )
            )}
            {unreadCount > 0 && (
              <span
                title={`${unreadCount} unread board ${unreadCount === 1 ? "message" : "messages"}`}
                className="inline-flex items-center px-1.5 py-0.5 rounded-full text-[10px] font-mono tabular-nums bg-blue-500/12 text-blue-700 dark:bg-blue-500/20 dark:text-blue-300"
              >
                {unreadCount} unread
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap shrink-0">
            {(agent.harness || agent.model) && (
              <span
                title={[agent.harness, agent.model].filter(Boolean).join(" / ")}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono border border-neutral-200 dark:border-neutral-800 text-neutral-600 dark:text-neutral-300"
              >
                {agent.harness && (
                  <span className="text-neutral-400 dark:text-neutral-500">
                    {agent.harness}
                  </span>
                )}
                {agent.harness && agent.model && (
                  <span className="text-neutral-300 dark:text-neutral-700">
                    /
                  </span>
                )}
                {agent.model && (
                  <span>{formatModelShort(agent.model)}</span>
                )}
              </span>
            )}

            {agent.workspaceBranch && (
              <span
                title={
                  agent.workspacePath
                    ? `${agent.workspaceBranch} (${agent.workspacePath})`
                    : agent.workspaceBranch
                }
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-mono bg-neutral-100 dark:bg-neutral-800/80 text-neutral-600 dark:text-neutral-300 max-w-[200px] truncate"
              >
                <GitBranch className="w-3 h-3 shrink-0 text-neutral-400" />
                <span className="truncate">{agent.workspaceBranch}</span>
              </span>
            )}
          </div>
        </div>

        {/* Live shimmering activity text */}
        {isWorking && agent.activityText && (
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 min-w-0">
              <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-500 shrink-0" />
              <span className="truncate bg-gradient-to-r from-neutral-900 via-neutral-500 to-neutral-900 dark:from-white dark:via-neutral-400 dark:to-white bg-clip-text text-transparent animate-live-shimmer font-medium">
                {agent.activityText}
              </span>
            </span>
            {agent.activityUpdatedAt && (
              <span className="text-[11px] font-mono text-neutral-400 dark:text-neutral-500 shrink-0 tabular-nums">
                {formatRelativeAge(agent.activityUpdatedAt, now)}
              </span>
            )}
          </div>
        )}

        {/* Quota or error alert */}
        {hasError && (
          <div
            className={`flex items-start gap-2 px-3 py-2 rounded-xl text-xs ${
              isQuotaError
                ? "bg-amber-500/12 dark:bg-amber-500/15 text-amber-900 dark:text-amber-200 border border-amber-300/60 dark:border-amber-700/50"
                : "bg-red-500/10 dark:bg-red-500/15 text-red-800 dark:text-red-200 border border-red-300/50 dark:border-red-800/50"
            }`}
          >
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <div className="min-w-0 space-y-0.5">
              <div className="font-mono text-[11px] font-medium">
                {isQuotaError
                  ? "Quota exhausted — switch model to resume"
                  : `Last error: ${agent.lastErrorKind}`}
              </div>
              {agent.lastErrorDetail && (
                <p className="text-[11px] opacity-85 line-clamp-2 [overflow-wrap:anywhere]">
                  {agent.lastErrorDetail}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Pending control notice */}
        {hasPendingControl && (
          <div className="text-[11px] font-mono text-neutral-500 dark:text-neutral-400 flex items-center gap-1.5">
            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
            <span>
              Pending control: {agent.desiredAction}
              {agent.desiredAction === "switch_model" && agent.desiredModel
                ? ` → ${agent.desiredModel}`
                : ""}
            </span>
          </div>
        )}

        {/* Controls */}
        {isProjectAdmin && onControlAgent && !isKilled && (
          <div className="pt-1 flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              {isWorking && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void runControl(agent.name, { action: "cancel" })}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:border-neutral-400 dark:hover:border-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors cursor-pointer disabled:opacity-40"
                >
                  <Square className="w-2.5 h-2.5" />
                  Cancel
                </button>
              )}

              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  if (isSwitchingThis) {
                    setSwitchingAgent(null);
                    setModelDraft("");
                  } else {
                    setSwitchingAgent(agent.name);
                    setModelDraft(agent.desiredModel ?? agent.model ?? "");
                  }
                }}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border transition-colors cursor-pointer disabled:opacity-40 ${
                  isQuotaError
                    ? "border-amber-500/60 bg-amber-500/15 text-amber-900 dark:text-amber-200 hover:bg-amber-500/25"
                    : "border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:border-neutral-400 dark:hover:border-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                }`}
              >
                <Sparkles className="w-3 h-3" />
                Switch Model
              </button>

              {agent.role !== "coordinator" && (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void runControl(agent.name, { action: "kill" })}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-medium border border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-red-600 hover:border-red-300 dark:text-neutral-400 dark:hover:text-red-400 dark:hover:border-red-800 transition-colors cursor-pointer disabled:opacity-40"
                >
                  <Skull className="w-3 h-3" />
                  Kill
                </button>
              )}
            </div>

            <span
              title={formatFullTimestamp(agent.updatedAt)}
              className="text-[11px] font-mono text-neutral-400 dark:text-neutral-500 tabular-nums"
            >
              updated {formatRelativeAge(agent.updatedAt, now)}
            </span>
          </div>
        )}

        {/* Inline switch model form */}
        {isSwitchingThis && isProjectAdmin && onControlAgent && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const nextModel = modelDraft.trim();
              if (!nextModel) return;
              void runControl(agent.name, {
                action: "switch_model",
                model: nextModel,
              });
            }}
            className="flex items-center gap-2 pt-1"
          >
            <input
              type="text"
              value={modelDraft}
              onChange={(e) => setModelDraft(e.target.value)}
              placeholder="e.g. claude-sonnet-4-6, gemini-2.5-pro…"
              autoFocus
              className="flex-1 min-w-0 px-3 py-1.5 text-xs font-mono rounded-xl border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0d0d0d] outline-none focus:border-neutral-500"
            />
            <button
              type="submit"
              disabled={!modelDraft.trim() || isBusy}
              className="px-3 py-1.5 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-40 cursor-pointer shrink-0"
            >
              {isBusy ? "Sending…" : "Apply"}
            </button>
            <button
              type="button"
              onClick={() => {
                setSwitchingAgent(null);
                setModelDraft("");
              }}
              className="px-2.5 py-1.5 rounded-full text-xs text-neutral-500 hover:text-black dark:hover:text-white cursor-pointer shrink-0"
            >
              Cancel
            </button>
          </form>
        )}
      </div>
    );
  };

  return (
    <div className="max-w-3xl mx-auto px-3.5 sm:px-6 py-4 sm:py-6 space-y-6">
      {controlError && (
        <div className="px-3.5 py-2.5 rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50/70 dark:bg-red-950/20 text-xs text-red-700 dark:text-red-300">
          {controlError}
        </div>
      )}

      {/* Workers Roster */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            <Users className="w-3.5 h-3.5" />
            <span>Workers</span>
            <span className="text-neutral-400 dark:text-neutral-500">
              ({liveAgents.length})
            </span>
          </div>
          {killedAgents.length > 0 && (
            <button
              type="button"
              onClick={() => setShowKilled((v) => !v)}
              className="text-xs font-mono text-neutral-400 hover:text-black dark:hover:text-white transition-colors cursor-pointer"
            >
              {showKilled
                ? `Hide ${killedAgents.length} killed`
                : `Show ${killedAgents.length} killed`}
            </button>
          )}
        </div>

        {liveAgents.length === 0 && !showKilled ? (
          <div className="rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 px-4 py-6 text-center text-xs text-neutral-400 dark:text-neutral-500">
            No active swarm workers reported yet. When Claire spawns helpers or
            sends heartbeats, they appear here.
          </div>
        ) : (
          <div className="space-y-2.5">
            {liveAgents.map(renderAgentCard)}
            {showKilled && killedAgents.map(renderAgentCard)}
          </div>
        )}
      </section>

      {/* Auto-extracted Screenshot Progress Reel */}
      {screenshots.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
              <Camera className="w-3.5 h-3.5" />
              <span>Progress Reel</span>
              <span className="text-neutral-400 dark:text-neutral-500">
                ({screenshots.length})
              </span>
            </div>
          </div>

          <MediaGalleryProvider resetKey={`swarm-reel-${projectId}-${screenshots.length}`}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {screenshots.map((shot) => (
                <div
                  key={shot.id}
                  className="rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50/50 dark:bg-[#0f0f0f] p-2.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <button
                        type="button"
                        onClick={() => jumpToSeq(shot.seq)}
                        className="px-1.5 py-0.5 rounded bg-neutral-200/75 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-300 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-[#0a0a0a] transition-colors cursor-pointer shrink-0"
                      >
                        #{shot.seq}
                      </button>
                      <span className="text-neutral-700 dark:text-neutral-300 truncate">
                        {formatUserHandle(shot.agent)}
                      </span>
                    </div>
                    <span
                      title={formatFullTimestamp(shot.createdAt)}
                      className="text-neutral-400 dark:text-neutral-500 shrink-0 tabular-nums"
                    >
                      {formatTimestamp(shot.createdAt, now)}
                    </span>
                  </div>
                  <MediaBlock
                    src={shot.src}
                    alt={shot.caption || `Progress screenshot #${shot.seq}`}
                    variant="highlight"
                  />
                </div>
              ))}
            </div>
          </MediaGalleryProvider>
        </section>
      )}

      {/* Board Feed */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 text-xs font-mono uppercase tracking-wider text-neutral-500 dark:text-neutral-400">
            <Hash className="w-3.5 h-3.5" />
            <span>Board</span>
            <span className="text-neutral-400 dark:text-neutral-500">
              ({filteredMessages.length}
              {filteredMessages.length !== boardMessages.length
                ? ` / ${boardMessages.length}`
                : ""}
              )
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            {channels.length > 1 && (
              <div className="inline-flex items-center gap-0.5 p-0.5 rounded-full bg-neutral-100 dark:bg-[#161616]">
                <button
                  type="button"
                  onClick={() => setChannelFilter("all")}
                  className={`px-2 py-0.5 text-[11px] font-mono rounded-full transition-colors cursor-pointer ${
                    channelFilter === "all"
                      ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                      : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                  }`}
                >
                  all
                </button>
                {channels.map((ch) => (
                  <button
                    key={ch}
                    type="button"
                    onClick={() => setChannelFilter(ch)}
                    className={`px-2 py-0.5 text-[11px] font-mono rounded-full transition-colors cursor-pointer ${
                      channelFilter === ch
                        ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                        : "text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white"
                    }`}
                  >
                    #{ch}
                  </button>
                ))}
              </div>
            )}

            {issueNumbers.length > 0 && (
              <select
                aria-label="Filter board by issue"
                value={issueFilter === "all" ? "all" : String(issueFilter)}
                onChange={(e) => {
                  const val = e.target.value;
                  setIssueFilter(val === "all" ? "all" : Number(val));
                }}
                className="px-2.5 py-1 rounded-full text-[11px] font-mono border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#121212] text-neutral-600 dark:text-neutral-300 outline-none cursor-pointer"
              >
                <option value="all">All issues</option>
                {issueNumbers.map((num) => (
                  <option key={num} value={String(num)}>
                    Issue #{num}
                  </option>
                ))}
              </select>
            )}
          </div>
        </div>

        {filteredMessages.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-neutral-200 dark:border-neutral-800 px-4 py-6 text-center text-xs text-neutral-400 dark:text-neutral-500">
            No board messages yet.
          </div>
        ) : (
          <div className="divide-y divide-neutral-100 dark:divide-neutral-800/70 rounded-2xl border border-neutral-200 dark:border-neutral-800 overflow-hidden bg-white dark:bg-[#0e0e0e]">
            {filteredMessages.map((msg) => {
              const isHighlighted = highlightedSeq === msg.seq;
              const isCoordinator =
                msg.agent === "coordinator" || msg.agent === "claire";
              return (
                <div
                  key={msg.seq}
                  id={`board-seq-${msg.seq}`}
                  className={`px-3.5 sm:px-4 py-3 space-y-1.5 transition-colors scroll-mt-14 ${
                    isHighlighted
                      ? "bg-amber-50/70 dark:bg-amber-950/25 ring-1 ring-inset ring-amber-400/60"
                      : ""
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-mono flex-wrap">
                    <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                      <button
                        type="button"
                        onClick={() => jumpToSeq(msg.seq)}
                        className="text-neutral-400 hover:text-black dark:text-neutral-500 dark:hover:text-white cursor-pointer shrink-0"
                        title={`Message #${msg.seq}`}
                      >
                        #{msg.seq}
                      </button>
                      <span
                        title={msg.agent}
                        className={`px-2 py-0.5 rounded-full text-[11px] max-w-full truncate ${
                          isCoordinator
                            ? "bg-black text-white dark:bg-white dark:text-[#0a0a0a]"
                            : "bg-neutral-100 text-neutral-700 dark:bg-[#1c1c1c] dark:text-neutral-200"
                        }`}
                      >
                        {formatUserHandle(msg.agent)}
                      </span>
                      {msg.channel && msg.channel !== "main" && (
                        <button
                          type="button"
                          onClick={() => setChannelFilter(msg.channel)}
                          className="text-[11px] text-neutral-400 hover:text-black dark:hover:text-white cursor-pointer"
                        >
                          #{msg.channel}
                        </button>
                      )}
                      {msg.issueNumber != null && (
                        <button
                          type="button"
                          onClick={() => onOpenIssueNumber?.(msg.issueNumber!)}
                          className="inline-flex items-center px-1.5 py-0.5 rounded text-[11px] bg-neutral-100 dark:bg-neutral-800/80 text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white cursor-pointer"
                        >
                          issue #{msg.issueNumber}
                        </button>
                      )}
                    </div>
                    <span
                      title={formatFullTimestamp(msg.createdAt)}
                      className="text-[11px] text-neutral-400 dark:text-neutral-500 shrink-0 tabular-nums"
                    >
                      {formatTimestamp(msg.createdAt, now, { seconds: true })}
                    </span>
                  </div>

                  <div className="text-[13px] text-neutral-800 dark:text-neutral-200 leading-relaxed [overflow-wrap:anywhere]">
                    {renderBoardText(msg.text, existingSeqs, jumpToSeq)}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Quick human message composer */}
        {onPostBoardMessage && (
          <form onSubmit={handlePostBoard} className="space-y-1.5">
            {postError && (
              <p className="text-xs text-red-600 dark:text-red-400">
                {postError}
              </p>
            )}
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={composerChannel}
                onChange={(e) => setComposerChannel(e.target.value)}
                aria-label="Board channel"
                placeholder="main"
                className="w-24 shrink-0 px-2.5 py-2 text-xs font-mono rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] outline-none focus:border-neutral-500"
              />
              <input
                type="text"
                value={composerText}
                onChange={(e) => setComposerText(e.target.value)}
                placeholder="Post to swarm board (use @name or @all to wake)…"
                className="flex-1 min-w-0 px-3 py-2 text-xs rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#0d0d0d] outline-none focus:border-neutral-500"
              />
              <button
                type="submit"
                disabled={!composerText.trim() || postingBoard}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full text-xs font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] hover:opacity-90 disabled:opacity-40 cursor-pointer shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                {postingBoard ? "Posting…" : "Post"}
              </button>
            </div>
          </form>
        )}
      </section>
    </div>
  );
};
