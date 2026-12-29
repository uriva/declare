import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronDown,
  Loader2,
  Sparkles,
  Square,
} from "lucide-react";
import type { EventLogSubView } from "./EventLogTab";
import type {
  AgentRun,
  LedgerEvent,
  ProjectAgent,
  ProjectLock,
} from "../types";
import {
  formatFullTimestamp,
  formatModelShort,
  formatUserHandle,
} from "../lib/format";
import {
  buildLiveActivityItems,
  extractEventIssueNumber,
  formatElapsedCompact,
  formatRelativeAge,
  isAgentActivelyWorking,
} from "../lib/runs";

interface LiveActivityBadgeProps {
  runs: AgentRun[];
  locks: ProjectLock[];
  events: LedgerEvent[];
  agents?: ProjectAgent[];
  isProjectAdmin?: boolean;
  onControlAgent?: (
    name: string,
    input: { action: "cancel" | "kill" | "switch_model"; model?: string },
  ) => Promise<void>;
  onOpenIssueNumber: (issueNumber: number) => void;
  onOpenEvent: (eventId: string) => void;
  onOpenLog: () => void;
  onOpenSwarm?: () => void;
  activeLogView?: EventLogSubView | null;
  defaultOpen?: boolean;
  align?: "left" | "right";
}

export const LiveActivityBadge = ({
  runs,
  locks,
  events,
  agents = [],
  isProjectAdmin = false,
  onControlAgent,
  onOpenIssueNumber,
  onOpenEvent,
  onOpenLog,
  onOpenSwarm,
  activeLogView = null,
  defaultOpen = false,
  align = "right",
}: LiveActivityBadgeProps) => {
  const [open, setOpen] = useState(defaultOpen);
  const [now, setNow] = useState(Date.now);
  const [switchingAgent, setSwitchingAgent] = useState<string | null>(null);
  const [modelDraft, setModelDraft] = useState("");
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [controlError, setControlError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const activeItems = useMemo(
    () => buildLiveActivityItems(runs, locks, now),
    [runs, locks, now],
  );
  const workingAgents = useMemo(
    () => agents.filter((a) => isAgentActivelyWorking(a, now)),
    [agents, now],
  );
  const workingAgentIssueNums = useMemo(
    () =>
      new Set(
        workingAgents
          .map((a) => a.issueNumber)
          .filter((n): n is number => typeof n === "number" && n > 0),
      ),
    [workingAgents],
  );
  const unrepresentedItems = useMemo(
    () =>
      activeItems.filter(
        (item) =>
          item.issueNumber == null || !workingAgentIssueNums.has(item.issueNumber),
      ),
    [activeItems, workingAgentIssueNums],
  );
  const quotaErroredAgents = useMemo(
    () =>
      agents.filter(
        (a) => a.state !== "killed" && a.lastErrorKind === "quota",
      ),
    [agents],
  );

  const isActive = activeItems.length > 0 || workingAgents.length > 0;
  const hasQuotaAlert = quotaErroredAgents.length > 0;
  const visible = isActive || hasQuotaAlert;

  useEffect(() => {
    if (!isActive && !open) return;
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [isActive, open]);

  useEffect(() => {
    if (!visible && open) setOpen(false);
  }, [visible, open]);

  useEffect(() => {
    if (!open) {
      setSwitchingAgent(null);
      setModelDraft("");
      setControlError(null);
      return;
    }
    const onPointerDown = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!visible) return null;

  const primaryAgent =
    workingAgents.find((a) => a.activityText?.trim()) ??
    workingAgents[0] ??
    null;
  const primaryItem = activeItems[0] ?? null;
  const startedAt =
    primaryItem?.startedAt ??
    primaryAgent?.activityUpdatedAt ??
    primaryAgent?.updatedAt ??
    now;
  const elapsedMs = Math.max(0, now - startedAt);
  const activeWorkerCount = Math.max(workingAgents.length, activeItems.length);
  const primaryActivityText = primaryAgent?.activityText?.trim() || null;

  const recentEvents = events.slice(0, 6);
  const tooltip = hasQuotaAlert
    ? `Quota exhausted on ${quotaErroredAgents.map((a) => formatUserHandle(a.name)).join(", ")}`
    : primaryActivityText
      ? `${primaryAgent ? formatUserHandle(primaryAgent.name) : "Agent"} — ${primaryActivityText}`
      : primaryItem?.detail
        ? `${primaryItem.label} — ${primaryItem.detail}`
        : "Agent is working";

  const handleControl = async (
    name: string,
    input: { action: "cancel" | "switch_model"; model?: string },
  ) => {
    if (!onControlAgent || busyKey) return;
    setControlError(null);
    setBusyKey(`${name}:${input.action}`);
    try {
      await onControlAgent(name, input);
      if (input.action === "switch_model") {
        setSwitchingAgent(null);
        setModelDraft("");
      }
    } catch (err) {
      setControlError(
        err instanceof Error ? err.message : "Could not control agent",
      );
    } finally {
      setBusyKey(null);
    }
  };

  const popoverAgents = [
    ...workingAgents,
    ...quotaErroredAgents.filter((a) => a.state !== "working"),
  ];
  const isOnLogEvents = activeLogView === "events";
  const isOnLogSwarm = activeLogView === "swarm";

  return (
    <div ref={containerRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-state={open ? "open" : "closed"}
        title={tooltip}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs whitespace-nowrap border transition-colors cursor-pointer shrink-0 max-w-[260px] ${
          hasQuotaAlert && !isActive
            ? open
              ? "border-amber-500 bg-amber-100 text-amber-950 ring-2 ring-amber-500/20 dark:border-amber-500 dark:bg-amber-950/65 dark:text-amber-100 dark:ring-amber-400/20"
              : "border-amber-400/80 bg-amber-50/80 text-amber-900 hover:border-amber-500 dark:border-amber-700/80 dark:bg-amber-950/35 dark:text-amber-200"
            : open
              ? "border-neutral-400 bg-neutral-100 text-black ring-2 ring-neutral-900/10 dark:border-neutral-600 dark:bg-neutral-800 dark:text-white dark:ring-white/10"
              : "text-neutral-700 hover:text-black dark:text-neutral-200 dark:hover:text-white border-neutral-200 dark:border-neutral-800 hover:border-neutral-400 dark:hover:border-neutral-600"
        }`}
      >
        {hasQuotaAlert && !isActive ? (
          <>
            <AlertTriangle
              aria-hidden="true"
              className="w-3.5 h-3.5 shrink-0 text-amber-600 dark:text-amber-400"
            />
            <span className="font-mono truncate">Quota exhausted</span>
          </>
        ) : (
          <>
            <Loader2
              aria-hidden="true"
              className="w-3.5 h-3.5 shrink-0 animate-spin text-emerald-500"
            />
            {primaryActivityText ? (
              <span className="truncate bg-gradient-to-r from-neutral-900 via-neutral-500 to-neutral-900 dark:from-white dark:via-neutral-400 dark:to-white bg-clip-text text-transparent animate-live-shimmer font-medium">
                {primaryActivityText}
              </span>
            ) : (
              <span className="font-mono tabular-nums">
                Working · {formatElapsedCompact(elapsedMs)}
              </span>
            )}
            {activeWorkerCount > 1 && (
              <span className="inline-flex items-center px-1.5 py-0.2 rounded-full text-[10px] font-mono tabular-nums bg-neutral-900 text-white dark:bg-white dark:text-[#0a0a0a] shrink-0">
                {activeWorkerCount}
              </span>
            )}
            {hasQuotaAlert && (
              <span
                title="Quota alert on worker"
                className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded-full text-[10px] font-mono bg-amber-500/20 text-amber-800 dark:text-amber-200 shrink-0"
              >
                <AlertTriangle className="w-2.5 h-2.5" />
                quota
              </span>
            )}
          </>
        )}
        <ChevronDown
          aria-hidden="true"
          className={`w-3 h-3 shrink-0 opacity-60 transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Live agent activity"
          className={`absolute top-full mt-2 z-40 w-80 sm:w-96 max-w-[calc(100vw-2rem)] rounded-2xl bg-white dark:bg-[#141414] border border-neutral-200 dark:border-neutral-800 shadow-lg overflow-hidden ${
            align === "left" ? "left-0" : "right-0"
          }`}
        >
          <div className="px-4 py-2.5 border-b border-neutral-100 dark:border-neutral-800/80 flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[11px] font-mono text-neutral-600 dark:text-neutral-300">
              {isActive ? (
                <>
                  <Loader2
                    aria-hidden="true"
                    className="w-3 h-3 animate-spin text-emerald-500 shrink-0"
                  />
                  Active now{activeWorkerCount > 1 ? ` (${activeWorkerCount})` : ""}
                </>
              ) : (
                <>
                  <AlertTriangle
                    aria-hidden="true"
                    className="w-3 h-3 text-amber-500 shrink-0"
                  />
                  Quota alert
                </>
              )}
            </span>
            <div className="flex items-center gap-2.5">
              {onOpenSwarm &&
                (isOnLogSwarm ? (
                  <span
                    aria-current="page"
                    className="text-[11px] font-mono text-neutral-400 dark:text-neutral-500"
                  >
                    On Swarm
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setOpen(false);
                      onOpenSwarm();
                    }}
                    className="text-[11px] font-medium text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer"
                  >
                    Swarm →
                  </button>
                ))}
              {isOnLogEvents ? (
                <span
                  aria-current="page"
                  className="text-[11px] font-mono text-neutral-400 dark:text-neutral-500"
                >
                  On Activity log
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenLog();
                  }}
                  className="text-[11px] font-medium text-neutral-500 hover:text-black dark:text-neutral-400 dark:hover:text-white transition-colors cursor-pointer"
                >
                  Full log →
                </button>
              )}
            </div>
          </div>

          {controlError && (
            <div className="px-4 py-2 text-[11px] text-red-600 dark:text-red-400 bg-red-50/70 dark:bg-red-950/20 border-b border-red-200/60 dark:border-red-900/50">
              {controlError}
            </div>
          )}

          {/* Swarm agents (active & quota-alerted) with remote controls */}
          {popoverAgents.length > 0 && (
            <div className="divide-y divide-neutral-100 dark:divide-neutral-800/70 bg-neutral-50/60 dark:bg-[#111111]">
              {popoverAgents.map((agent) => {
                const isQuota = agent.lastErrorKind === "quota";
                const isWorking = agent.state === "working";
                const isSwitching = switchingAgent === agent.name;
                const isBusy = busyKey?.startsWith(`${agent.name}:`) ?? false;
                return (
                  <div key={agent.name} className="px-4 py-2.5 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                            isWorking
                              ? "bg-emerald-500 animate-pulse"
                              : "bg-amber-500"
                          }`}
                        />
                        <span className="text-neutral-900 dark:text-neutral-100 font-medium truncate">
                          {formatUserHandle(agent.name)}
                        </span>
                        {agent.issueNumber != null && (
                          <button
                            type="button"
                            onClick={() => {
                              setOpen(false);
                              onOpenIssueNumber(agent.issueNumber!);
                            }}
                            className="px-1.5 py-0.2 rounded bg-neutral-200/80 dark:bg-neutral-800 text-neutral-700 dark:text-neutral-200 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-[#0a0a0a] transition-colors cursor-pointer shrink-0"
                          >
                            #{agent.issueNumber}
                          </button>
                        )}
                        {agent.model && (
                          <span className="text-neutral-400 dark:text-neutral-500 truncate">
                            · {formatModelShort(agent.model)}
                          </span>
                        )}
                      </div>
                      <span className="text-neutral-400 dark:text-neutral-500 tabular-nums shrink-0">
                        {formatRelativeAge(
                          agent.activityUpdatedAt ?? agent.updatedAt,
                          now,
                        )}
                      </span>
                    </div>

                    {isWorking && agent.activityText && (
                      <p className="text-xs leading-relaxed line-clamp-2 bg-gradient-to-r from-neutral-800 via-neutral-500 to-neutral-800 dark:from-neutral-100 dark:via-neutral-400 dark:to-neutral-100 bg-clip-text text-transparent animate-live-shimmer">
                        {agent.activityText}
                      </p>
                    )}

                    {isQuota && (
                      <div className="flex items-center gap-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                        <AlertTriangle className="w-3 h-3 shrink-0" />
                        <span className="truncate">
                          {agent.lastErrorDetail || "Quota exhausted"}
                        </span>
                      </div>
                    )}

                    {isProjectAdmin && onControlAgent && (
                      <div className="flex items-center gap-1.5 pt-0.5 flex-wrap">
                        {isWorking && (
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() =>
                              void handleControl(agent.name, {
                                action: "cancel",
                              })
                            }
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 cursor-pointer disabled:opacity-40"
                          >
                            <Square className="w-2.5 h-2.5" />
                            Cancel turn
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => {
                            if (isSwitching) {
                              setSwitchingAgent(null);
                              setModelDraft("");
                            } else {
                              setSwitchingAgent(agent.name);
                              setModelDraft(
                                agent.desiredModel ?? agent.model ?? "",
                              );
                            }
                          }}
                          className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border cursor-pointer disabled:opacity-40 ${
                            isQuota
                              ? "border-amber-500/60 bg-amber-500/15 text-amber-900 dark:text-amber-200 hover:bg-amber-500/25"
                              : "border-neutral-200 dark:border-neutral-700 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800"
                          }`}
                        >
                          <Sparkles className="w-2.5 h-2.5" />
                          Switch model
                        </button>
                      </div>
                    )}

                    {isSwitching && isProjectAdmin && onControlAgent && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          const nextModel = modelDraft.trim();
                          if (!nextModel) return;
                          void handleControl(agent.name, {
                            action: "switch_model",
                            model: nextModel,
                          });
                        }}
                        className="flex items-center gap-1.5 pt-1"
                      >
                        <input
                          type="text"
                          value={modelDraft}
                          onChange={(e) => setModelDraft(e.target.value)}
                          placeholder="model name…"
                          autoFocus
                          className="flex-1 min-w-0 px-2.5 py-1 text-[11px] font-mono rounded-lg border border-neutral-200 dark:border-neutral-700 bg-white dark:bg-[#0d0d0d] outline-none focus:border-neutral-500"
                        />
                        <button
                          type="submit"
                          disabled={!modelDraft.trim() || isBusy}
                          className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-black text-white dark:bg-white dark:text-[#0a0a0a] disabled:opacity-40 cursor-pointer shrink-0"
                        >
                          Go
                        </button>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Legacy runs / locks items */}
          {unrepresentedItems.length > 0 && (
            <div className="divide-y divide-neutral-100 dark:divide-neutral-800/70 bg-neutral-50/50 dark:bg-[#111111] border-t border-neutral-100 dark:border-neutral-800/80">
              {unrepresentedItems.map((item) => {
                const inner = (
                  <>
                    <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                      <span className="text-neutral-900 dark:text-neutral-100 font-medium truncate">
                        {item.label}
                      </span>
                      <span className="text-neutral-400 dark:text-neutral-500 tabular-nums shrink-0">
                        {formatElapsedCompact(now - item.startedAt)}
                      </span>
                    </div>
                    {item.detail && (
                      <p className="mt-0.5 text-xs text-neutral-600 dark:text-neutral-300 leading-relaxed line-clamp-2">
                        {item.detail}
                      </p>
                    )}
                  </>
                );

                if (item.issueNumber != null) {
                  const num = item.issueNumber;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        onOpenIssueNumber(num);
                      }}
                      className="w-full text-left px-4 py-2.5 hover:bg-neutral-100/70 dark:hover:bg-[#1a1a1a] transition-colors cursor-pointer"
                    >
                      {inner}
                    </button>
                  );
                }
                return (
                  <div key={item.id} className="px-4 py-2.5">
                    {inner}
                  </div>
                );
              })}
            </div>
          )}

          {recentEvents.length > 0 && (
            <>
              <div className="px-4 py-2 border-t border-neutral-100 dark:border-neutral-800/80 text-[11px] font-mono text-neutral-400 dark:text-neutral-500">
                Recent events
              </div>
              <div className="divide-y divide-neutral-100 dark:divide-neutral-800/70 max-h-60 overflow-y-auto">
                {recentEvents.map((evt) => {
                  const issueNum = extractEventIssueNumber(evt);
                  return (
                    <button
                      key={evt.id}
                      type="button"
                      onClick={() => {
                        setOpen(false);
                        if (issueNum != null) {
                          onOpenIssueNumber(issueNum);
                        } else {
                          onOpenEvent(evt.id);
                        }
                      }}
                      className="w-full text-left px-4 py-2.5 hover:bg-neutral-50 dark:hover:bg-[#1a1a1a] transition-colors cursor-pointer"
                    >
                      <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                        <span className="text-neutral-700 dark:text-neutral-300 truncate">
                          {formatUserHandle(evt.actor)}
                        </span>
                        <span
                          title={formatFullTimestamp(evt.timestamp)}
                          className="text-neutral-400 dark:text-neutral-500 shrink-0 tabular-nums"
                        >
                          {formatRelativeAge(evt.timestamp, now)}
                        </span>
                      </div>
                      <p className="mt-0.5 text-xs text-neutral-600 dark:text-neutral-400 leading-relaxed line-clamp-2">
                        {evt.summary}
                      </p>
                    </button>
                  );
                })}
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
};
