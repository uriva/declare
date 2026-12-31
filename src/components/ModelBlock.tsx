import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronRight, RefreshCw } from "lucide-react";
import { api } from "../api";
import type {
  ModelNode,
  ModelNodeStatus,
  ModelResult,
  ModelSummaryStatus,
} from "../types";
import { parseModelDirectives } from "../lib/modelSpec";
import { buildIssuePath } from "../lib/urls";

interface ModelBlockProps {
  rawCode: string;
  projectId?: string;
  projectSlug?: string;
  onOpenIssueNumber?: (issueNumber: number) => void;
  inGrid?: boolean;
}

interface CachedModelEntry {
  model: ModelResult;
  storedAt: number;
}

const modelMemoryCache = new Map<string, CachedModelEntry>();
const inFlightModelRequests = new Map<string, Promise<ModelResult>>();

const cacheKey = (projectId: string | undefined, code: string): string =>
  `${projectId ?? ""}::${code.replace(/\r\n/g, "\n").trim()}`;

const STATUS_BADGE: Record<
  ModelSummaryStatus,
  { label: string; dot: string; pill: string }
> = {
  on_track: {
    label: "On track",
    dot: "bg-emerald-500",
    pill: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
  },
  conditional_on_assumptions: {
    label: "Based on assumptions",
    dot: "bg-amber-500",
    pill: "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/25",
  },
  in_progress: {
    label: "In progress",
    dot: "bg-sky-500",
    pill: "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25",
  },
  needs_attention: {
    label: "Needs review",
    dot: "bg-amber-500",
    pill: "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/25",
  },
};

const NODE_STATUS: Record<ModelNodeStatus, { label: string; dot: string }> = {
  live_verified: { label: "Live", dot: "bg-emerald-500" },
  proved: { label: "Holding", dot: "bg-emerald-500" },
  proved_diagnosis: { label: "Checked today", dot: "bg-emerald-500" },
  open_gap: { label: "Open", dot: "bg-sky-500" },
  untested_bet: { label: "Assumption", dot: "bg-amber-500" },
  incomplete: { label: "In progress", dot: "bg-neutral-400 dark:bg-neutral-500" },
  depends_on_bets: { label: "Needs check", dot: "bg-amber-500" },
  compile_error: { label: "Needs review", dot: "bg-red-500" },
};

const RISK_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 };
const RISK_STYLE: Record<string, { label: string; cls: string }> = {
  high: {
    label: "High risk",
    cls: "bg-red-500/10 text-red-700 dark:text-red-300 border-red-500/25",
  },
  medium: {
    label: "Medium risk",
    cls: "bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/25",
  },
  low: {
    label: "Low risk",
    cls: "bg-neutral-200/70 text-neutral-700 dark:bg-neutral-800 dark:text-neutral-300 border-neutral-300/70 dark:border-neutral-700",
  },
};

const formatRelative = (ms: number): string => {
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return "just now";
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 48) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
};

const IssueChip = ({
  num,
  projectSlug,
  onOpenIssueNumber,
}: {
  num: number;
  projectSlug?: string;
  onOpenIssueNumber?: (n: number) => void;
}) => {
  const href = projectSlug ? buildIssuePath(projectSlug, num) : undefined;
  return (
    <a
      href={href}
      onClick={(e) => {
        if (onOpenIssueNumber) {
          e.preventDefault();
          e.stopPropagation();
          onOpenIssueNumber(num);
        } else {
          e.stopPropagation();
        }
      }}
      className="inline-flex items-center px-1.5 py-0.5 rounded font-mono text-[11px] leading-none border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:border-neutral-900 dark:hover:border-neutral-300 hover:text-neutral-950 dark:hover:text-white transition-colors shrink-0"
    >
      #{num}
    </a>
  );
};

export const ModelBlock = memo(
  ({
    rawCode,
    projectId,
    projectSlug,
    onOpenIssueNumber,
    inGrid = false,
  }: ModelBlockProps) => {
    const normalized = useMemo(
      () => rawCode.replace(/\r\n/g, "\n").trim(),
      [rawCode],
    );
    const directives = useMemo(
      () => parseModelDirectives(normalized),
      [normalized],
    );
    const key = cacheKey(projectId, normalized);
    const initialCached = modelMemoryCache.get(key)?.model ?? null;

    const [model, setModel] = useState<ModelResult | null>(initialCached);
    const [loading, setLoading] = useState<boolean>(!initialCached && Boolean(projectId));
    const [refreshing, setRefreshing] = useState<boolean>(false);
    const [error, setError] = useState<string | null>(null);
    const [showPlanTree, setShowPlanTree] = useState<boolean>(false);
    const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
    const [selectedId, setSelectedId] = useState<string | null>(null);

    const [simDays, setSimDays] = useState<number>(65);
    const [simNewMrr, setSimNewMrr] = useState<number>(50);
    const sandboxSeededRef = useRef<string | null>(null);

    const loadModel = useCallback(
      async (forceRefresh = false) => {
        if (!projectId) {
          setLoading(false);
          return;
        }
        if (forceRefresh) setRefreshing(true);
        else if (!modelMemoryCache.has(key)) setLoading(true);
        setError(null);

        try {
          let promise = !forceRefresh ? inFlightModelRequests.get(key) : undefined;
          if (!promise) {
            promise = api
              .runProjectModel(projectId, normalized, { forceRefresh })
              .then((res) => res.model);
            if (!forceRefresh) inFlightModelRequests.set(key, promise);
          }
          const result = await promise;
          modelMemoryCache.set(key, { model: result, storedAt: Date.now() });
          setModel(result);
        } catch (err) {
          setError(err instanceof Error ? err.message : "Could not check this plan right now.");
        } finally {
          inFlightModelRequests.delete(key);
          setLoading(false);
          setRefreshing(false);
        }
      },
      [key, normalized, projectId],
    );

    useEffect(() => {
      if (modelMemoryCache.has(key)) {
        setModel(modelMemoryCache.get(key)!.model);
        setLoading(false);
        return;
      }
      void loadModel(false);
    }, [key, loadModel]);

    useEffect(() => {
      if (!model?.sandboxDefaults) return;
      const seedKey = `${key}::${model.verifiedAt}`;
      if (sandboxSeededRef.current === seedKey) return;
      sandboxSeededRef.current = seedKey;
      setSimDays(model.sandboxDefaults.liveDays);
      setSimNewMrr(model.sandboxDefaults.liveNewMrr);
    }, [key, model]);

    useEffect(() => {
      if (!model?.audit.rootId || expandedIds.size > 0) return;
      const next = new Set<string>([model.audit.rootId]);
      const rootNode = model.nodes.find((n) => n.id === model.audit.rootId);
      for (const cid of rootNode?.children ?? []) next.add(cid);
      setExpandedIds(next);
    }, [model, expandedIds.size]);

    const nodeById = useMemo(() => {
      const m = new Map<string, ModelNode>();
      for (const n of model?.nodes ?? []) m.set(n.id, n);
      return m;
    }, [model]);

    const diagnoses = useMemo(
      () =>
        (model?.audit.diagnoses ?? [])
          .map((id) => nodeById.get(id))
          .filter((n): n is ModelNode => Boolean(n)),
      [model, nodeById],
    );

    const assumptions = useMemo(
      () =>
        (model?.audit.bets ?? [])
          .map((id) => nodeById.get(id))
          .filter((n): n is ModelNode => Boolean(n))
          .sort((a, b) => {
            const ra = RISK_ORDER[a.risk ?? "low"] ?? 3;
            const rb = RISK_ORDER[b.risk ?? "low"] ?? 3;
            return ra - rb || a.title.localeCompare(b.title);
          }),
      [model, nodeById],
    );

    const title = model?.title ?? directives.title ?? "Plan check";

    if (loading) {
      return (
        <div
          className={`${
            inGrid ? "h-full flex flex-col min-w-0" : "my-4"
          } rounded-2xl border border-neutral-200/90 dark:border-neutral-800 bg-white dark:bg-[#111] p-4 sm:p-5`}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
              {title}
            </span>
            <span className="font-mono text-xs text-neutral-400">Checking numbers…</span>
          </div>
          <div className="mt-3 h-3 w-2/3 rounded bg-neutral-100 dark:bg-neutral-800 animate-pulse" />
        </div>
      );
    }

    if (error || !model) {
      return (
        <div
          className={`${
            inGrid ? "h-full flex flex-col min-w-0" : "my-4"
          } rounded-2xl border border-amber-200/90 dark:border-amber-900/50 bg-amber-50/60 dark:bg-amber-950/20 p-4 sm:p-5`}
        >
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium text-neutral-900 dark:text-neutral-100">
              {title}
            </span>
            {projectId && (
              <button
                type="button"
                onClick={() => void loadModel(true)}
                className="inline-flex items-center gap-1 text-xs text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white cursor-pointer"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
                Retry
              </button>
            )}
          </div>
          <p className="mt-1.5 text-xs text-amber-900/90 dark:text-amber-200/90">
            The numbers in this plan could not be checked right now. Claire can review and update it.
          </p>
        </div>
      );
    }

    const badge = STATUS_BADGE[model.audit.summaryStatus] ?? STATUS_BADGE.in_progress;
    const hasHardIssue =
      model.audit.errorCount > 0 || model.audit.unregisteredAxioms.length > 0;
    const sandbox = model.sandboxDefaults;

    const renderTreeRow = (id: string, depth: number, seen: Set<string>) => {
      if (seen.has(id)) return null;
      const node = nodeById.get(id);
      if (!node) return null;
      const nextSeen = new Set(seen);
      nextSeen.add(id);
      const kids = node.children.filter((cid) => nodeById.has(cid));
      const isOpen = expandedIds.has(id);
      const isSelected = selectedId === id;
      const st = NODE_STATUS[node.status] ?? NODE_STATUS.incomplete;

      return (
        <div key={id}>
          <div
            onClick={() => setSelectedId(isSelected ? null : id)}
            className={`flex items-start gap-2 rounded-lg px-2 py-1.5 cursor-pointer transition-colors ${
              isSelected
                ? "bg-neutral-100 dark:bg-neutral-800/80"
                : "hover:bg-neutral-50 dark:hover:bg-neutral-900/60"
            }`}
          >
            {kids.length > 0 ? (
              <button
                type="button"
                aria-label={isOpen ? "Collapse" : "Expand"}
                onClick={(e) => {
                  e.stopPropagation();
                  setExpandedIds((prev) => {
                    const next = new Set(prev);
                    if (next.has(id)) next.delete(id);
                    else next.add(id);
                    return next;
                  });
                }}
                className="mt-0.5 text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-100 cursor-pointer shrink-0"
              >
                {isOpen ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
              </button>
            ) : (
              <span className="w-3.5 shrink-0" />
            )}
            <span className={`w-2 h-2 rounded-full mt-1.5 shrink-0 ${st.dot}`} />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 flex-wrap">
                <span
                  className={`text-[13px] leading-snug text-neutral-900 dark:text-neutral-100 ${
                    depth === 0 ? "font-semibold" : "font-medium"
                  }`}
                >
                  {node.title}
                </span>
                {node.issue != null && (
                  <IssueChip
                    num={node.issue}
                    projectSlug={projectSlug}
                    onOpenIssueNumber={onOpenIssueNumber}
                  />
                )}
              </div>
              <div className="flex items-center gap-2 flex-wrap mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">
                <span>{st.label}</span>
                {node.observed && (
                  <span className="font-mono">{node.observed}</span>
                )}
                {node.target && (
                  <span className="font-mono">→ {node.target}</span>
                )}
              </div>
              {isSelected && node.detail && (
                <p className="mt-1.5 text-xs leading-relaxed text-neutral-600 dark:text-neutral-300">
                  {node.detail}
                </p>
              )}
            </div>
          </div>
          {kids.length > 0 && isOpen && (
            <div className="ml-4 pl-2.5 border-l border-neutral-200 dark:border-neutral-800 space-y-0.5">
              {kids.map((cid) => renderTreeRow(cid, depth + 1, nextSeen))}
            </div>
          )}
        </div>
      );
    };

    const simSteadyMrr = sandbox ? Math.floor((simNewMrr * simDays) / 30) : 0;
    const simReqNewMrr = sandbox
      ? Math.ceil((sandbox.targetMrr * 30) / Math.max(1, simDays))
      : 0;
    const simLtv = sandbox
      ? Math.floor(((sandbox.unitPriceUsd ?? 10) * simDays) / 30)
      : 0;
    const simPasses = sandbox ? simSteadyMrr >= sandbox.targetMrr : false;

    return (
      <div
        className={`${
          inGrid ? "h-full flex flex-col min-w-0" : "my-4"
        } rounded-2xl border border-neutral-200/90 dark:border-neutral-800 bg-white dark:bg-[#111] p-4 sm:p-5 space-y-4 not-prose`}
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-[15px] font-semibold tracking-tight text-neutral-950 dark:text-white">
                {title}
              </h3>
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[11px] font-medium ${badge.pill}`}
              >
                <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />
                {badge.label}
              </span>
            </div>
            <p className="mt-1 text-[13px] leading-relaxed text-neutral-600 dark:text-neutral-300">
              {model.summary}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="font-mono text-[11px] text-neutral-400 dark:text-neutral-500 hidden sm:inline">
              {formatRelative(model.verifiedAt)}
            </span>
            {projectId && (
              <button
                type="button"
                title="Refresh plan check"
                aria-label="Refresh plan check"
                onClick={() => void loadModel(true)}
                className="p-1.5 rounded-lg border border-neutral-200 dark:border-neutral-800 text-neutral-500 hover:text-black dark:hover:text-white hover:border-neutral-400 dark:hover:border-neutral-600 transition-colors cursor-pointer"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`}
                />
              </button>
            )}
          </div>
        </div>

        {/* Plain-English warning when numbers fail to line up */}
        {hasHardIssue && (
          <div className="rounded-xl border border-amber-200/90 dark:border-amber-900/50 bg-amber-50/70 dark:bg-amber-950/20 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
            The numbers in this plan don&apos;t line up right now — Claire has been notified to check.
          </div>
        )}

        {/* What the numbers show */}
        {diagnoses.length > 0 && (
          <div className="space-y-2">
            <div className="font-mono text-[10.5px] uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
              What the numbers show
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {diagnoses.map((d) => (
                <div
                  key={d.id}
                  className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/70 dark:bg-neutral-900/40 px-3 py-2.5 space-y-1"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[12.5px] font-medium leading-snug text-neutral-900 dark:text-neutral-100">
                      {d.title}
                    </span>
                    {d.issue != null && (
                      <IssueChip
                        num={d.issue}
                        projectSlug={projectSlug}
                        onOpenIssueNumber={onOpenIssueNumber}
                      />
                    )}
                  </div>
                  {d.observed && (
                    <div className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                      {d.observed}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Untested assumptions */}
        {assumptions.length > 0 && (
          <div className="space-y-2">
            <div className="font-mono text-[10.5px] uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
              Assumptions still untested ({assumptions.length})
            </div>
            <div className="space-y-1.5">
              {assumptions.map((a) => {
                const risk = RISK_STYLE[a.risk ?? "medium"] ?? RISK_STYLE.medium;
                return (
                  <div
                    key={a.id}
                    className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 px-3 py-2 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5"
                  >
                    <div className="min-w-0 flex items-center gap-2 flex-wrap">
                      <span className={`px-1.5 py-0.5 rounded-full border text-[10px] font-medium shrink-0 ${risk.cls}`}>
                        {risk.label}
                      </span>
                      <span className="text-[12.5px] text-neutral-900 dark:text-neutral-100 leading-snug">
                        {a.title}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {a.observed && (
                        <span className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                          {a.observed}
                        </span>
                      )}
                      {a.issue != null && (
                        <IssueChip
                          num={a.issue}
                          projectSlug={projectSlug}
                          onOpenIssueNumber={onOpenIssueNumber}
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Compact What-if slider when present */}
        {sandbox && (
          <div className="rounded-xl border border-neutral-200/80 dark:border-neutral-800 bg-neutral-50/60 dark:bg-neutral-900/35 p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="font-mono text-[10.5px] uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
                What if?
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setSimDays(sandbox.liveDays);
                    setSimNewMrr(sandbox.liveNewMrr);
                  }}
                  className="px-2 py-0.5 rounded-full text-[11px] border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:border-neutral-900 dark:hover:border-neutral-200 cursor-pointer"
                >
                  Today ({sandbox.liveDays}d · ${sandbox.liveNewMrr})
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSimDays(sandbox.planDays);
                    setSimNewMrr(sandbox.planNewMrr);
                  }}
                  className="px-2 py-0.5 rounded-full text-[11px] border border-neutral-200 dark:border-neutral-700 text-neutral-600 dark:text-neutral-300 hover:border-neutral-900 dark:hover:border-neutral-200 cursor-pointer"
                >
                  Plan ({sandbox.planDays}d · ${sandbox.planNewMrr})
                </button>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="space-y-1 text-xs text-neutral-700 dark:text-neutral-300">
                <div className="flex justify-between">
                  <span>Average customer lifetime</span>
                  <span className="font-mono font-medium">{simDays}d</span>
                </div>
                <input
                  type="range"
                  min={30}
                  max={365}
                  value={simDays}
                  onChange={(e) => setSimDays(Number(e.target.value))}
                  className="w-full accent-neutral-900 dark:accent-white cursor-pointer"
                />
              </label>
              <label className="space-y-1 text-xs text-neutral-700 dark:text-neutral-300">
                <div className="flex justify-between">
                  <span>New monthly revenue added</span>
                  <span className="font-mono font-medium">${simNewMrr}/mo</span>
                </div>
                <input
                  type="range"
                  min={10}
                  max={600}
                  value={simNewMrr}
                  onChange={(e) => setSimNewMrr(Number(e.target.value))}
                  className="w-full accent-neutral-900 dark:accent-white cursor-pointer"
                />
              </label>
            </div>
            <div className="flex items-center justify-between gap-3 flex-wrap pt-1 border-t border-neutral-200/70 dark:border-neutral-800 text-xs">
              <div>
                <span className="text-neutral-500 dark:text-neutral-400">Steady-state: </span>
                <span
                  className={`font-mono font-semibold ${
                    simPasses
                      ? "text-emerald-700 dark:text-emerald-400"
                      : "text-red-600 dark:text-red-400"
                  }`}
                >
                  ${simSteadyMrr.toLocaleString()}/mo
                </span>
                <span className="text-neutral-400"> vs ${sandbox.targetMrr.toLocaleString()}/mo</span>
              </div>
              <div className="font-mono text-[11px] text-neutral-500 dark:text-neutral-400">
                Needs ${simReqNewMrr}/mo at {simDays}d · LTV ${simLtv}
              </div>
            </div>
          </div>
        )}

        {/* Collapsible full breakdown tree */}
        {model.audit.rootId && (
          <div className="pt-1 border-t border-neutral-100 dark:border-neutral-800/80">
            <button
              type="button"
              onClick={() => setShowPlanTree((v) => !v)}
              className="flex items-center gap-1.5 text-xs font-medium text-neutral-600 dark:text-neutral-300 hover:text-black dark:hover:text-white cursor-pointer"
            >
              {showPlanTree ? (
                <ChevronDown className="w-3.5 h-3.5" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5" />
              )}
              <span>
                {showPlanTree ? "Hide" : "How the plan adds up"} ({model.audit.openGapCount} open · {model.audit.betCount} assumptions · {model.audit.provedCount} holding)
              </span>
            </button>
            {showPlanTree && (
              <div className="mt-2.5 space-y-0.5">
                {renderTreeRow(model.audit.rootId, 0, new Set())}
              </div>
            )}
          </div>
        )}
      </div>
    );
  },
);
