// Shared parser and result assembler for Markdown-embedded ```model blocks.
// Models are checked server-side on LeanWarp (hidden from end users) and
// fed by live numeric facts cached from existing Safescript ```widget blocks.

import type {
  ModelAudit,
  ModelDiagnostic,
  ModelNode,
  ModelNodeKind,
  ModelNodeStatus,
  ModelResult,
  ModelSandboxDefaults,
  ModelSummary,
  ModelSummaryStatus,
} from "../types";

export const MODEL_LANG_RE = /^language-(model|proof|lean)$/i;

export const DEFAULT_MODEL_REFRESH_MINUTES = 12 * 60; // 12h default to conserve verification credits
export const MIN_MODEL_REFRESH_MINUTES = 60; // 1h minimum
export const MAX_MODEL_REFRESH_MINUTES = 7 * 24 * 60; // 7d maximum

export interface ParsedModelDirectives {
  title: string | null;
  refreshMinutes: number;
  facts: string[] | null; // null = bind all cached document widgets
  root: string | null;
  altRoot: string | null;
  sandbox: ModelSandboxDefaults | null;
}

export interface ParsedLeanAnnotation {
  declName: string; // short or qualified name from declaration line
  declKind: "theorem" | "lemma" | "axiom" | "def";
  kind: ModelNodeKind | null;
  title: string | null;
  detail: string;
  issue: number | null;
  widget: string | null;
  observed: string | null;
  target: string | null;
  risk: "high" | "medium" | "low" | null;
  isRoot: boolean;
  isAltRoot: boolean;
  leanSource: string;
  startLine: number;
}

export interface LeanWarpDeclInfo {
  name: string;
  kind: string;
  type: string;
  start_line?: number;
  end_line?: number;
  dependencies?: string[];
  local_dependencies?: string[];
}

export interface LeanWarpHoleInfo {
  declaration?: string | null;
  kind?: string;
  unfinished?: boolean;
  goals?: Array<{ target?: string; hypotheses?: unknown[] }>;
}

const VALID_NODE_KINDS = new Set<ModelNodeKind>([
  "goal",
  "lemma",
  "live_fact",
  "verified_fact",
  "bet",
  "gap",
  "constraint",
  "diagnosis",
  "alt_path",
]);

const STD_LEAN_AXIOMS = new Set(["propext", "Classical.choice", "Quot.sound"]);

export const DECLARE_MODEL_PRELUDE_LEAN = `/-
  DeclareModel.lean — zero-Mathlib helper prelude for strategy & unit-economics models.
  Basis points: 1% = 100 bps, 0.1% = 10 bps, 100% = 10000 bps.
-/

namespace DeclareModel

def steadyStateMrr (newMrrPerMonth avgLifetimeDays : Nat) : Nat :=
  newMrrPerMonth * avgLifetimeDays / 30

def slotLtvUsd (monthlyPriceUsd avgLifetimeDays : Nat) : Nat :=
  monthlyPriceUsd * avgLifetimeDays / 30

def bpsOf (value bps : Nat) : Nat :=
  value * bps / 10000

def channelMrr (visitors convBps priceUsd : Nat) : Nat :=
  bpsOf visitors convBps * priceUsd

def funnelPaid (visitors step1Bps step2Bps : Nat) : Nat :=
  bpsOf (bpsOf visitors step1Bps) step2Bps

def inRange (x lo hi : Nat) : Prop :=
  lo ≤ x ∧ x ≤ hi

end DeclareModel
`;

const createModelBlockRegex = () =>
  /```(?:model|proof|lean)\s*\n([\s\S]*?)```/gi;

export const extractDocumentModelCodes = (markdown: string): string[] => {
  const normalized = markdown.replace(/\r\n/g, "\n");
  const blocks: string[] = [];
  const re = createModelBlockRegex();
  let match: RegExpExecArray | null;
  while ((match = re.exec(normalized)) !== null) {
    const body = match[1].trim();
    if (body) blocks.push(body);
  }
  return blocks;
};

export const collapseDocumentModels = (
  markdown: string,
): { content: string; modelCount: number } => {
  const normalized = markdown.replace(/\r\n/g, "\n");
  let modelCount = 0;
  const content = normalized.replace(
    createModelBlockRegex(),
    (_full, body: string) => {
      modelCount += 1;
      const directives = parseModelDirectives(body.trim());
      return directives.title ? `[model: ${directives.title}]` : "[model]";
    },
  );
  return { content, modelCount };
};

const parseRefreshMinutes = (raw: string): number => {
  const m = raw.trim().toLowerCase().match(/^(\d+)\s*(m|min|mins|h|hr|hrs|d|day|days)?$/);
  if (!m) return DEFAULT_MODEL_REFRESH_MINUTES;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return DEFAULT_MODEL_REFRESH_MINUTES;
  const unit = m[2] ?? "m";
  const mins = unit.startsWith("d") ? n * 1440 : unit.startsWith("h") ? n * 60 : n;
  return Math.max(MIN_MODEL_REFRESH_MINUTES, Math.min(MAX_MODEL_REFRESH_MINUTES, Math.round(mins)));
};

const parseSandboxDirective = (raw: string): ModelSandboxDefaults | null => {
  // Format: liveDays=65, liveNewMrr=50, planDays=180, planNewMrr=170, targetMrr=1000, unitPrice=10
  const map: Record<string, number> = {};
  for (const part of raw.split(",")) {
    const kv = part.split("=").map((s) => s.trim());
    if (kv.length !== 2) continue;
    const num = Number(kv[1]);
    if (Number.isFinite(num) && num >= 0) map[kv[0].toLowerCase()] = Math.round(num);
  }
  const liveDays = map.livedays;
  const liveNewMrr = map.livenewmrr;
  const planDays = map.plandays;
  const planNewMrr = map.plannewmrr;
  const targetMrr = map.targetmrr ?? 1000;
  if (
    liveDays == null ||
    liveNewMrr == null ||
    planDays == null ||
    planNewMrr == null
  ) {
    return null;
  }
  return {
    liveDays,
    liveNewMrr,
    planDays,
    planNewMrr,
    targetMrr,
    ...(map.unitprice != null ? { unitPriceUsd: map.unitprice } : {}),
  };
};

export const parseModelDirectives = (rawCode: string): ParsedModelDirectives => {
  const directives: ParsedModelDirectives = {
    title: null,
    refreshMinutes: DEFAULT_MODEL_REFRESH_MINUTES,
    facts: null,
    root: null,
    altRoot: null,
    sandbox: null,
  };

  const lines = rawCode.replace(/\r\n/g, "\n").split("\n");
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (!trimmed.startsWith("--") && !trimmed.startsWith("//")) break;
    const match = trimmed.match(/^(?:--|\/\/)\s*([a-zA-Z_-]+)\s*:\s*(.+)$/);
    if (!match) continue;
    const key = match[1].toLowerCase();
    const val = match[2].trim();
    if (key === "title" && val) {
      directives.title = val.slice(0, 120);
    } else if (key === "refresh" && val) {
      directives.refreshMinutes = parseRefreshMinutes(val);
    } else if (key === "facts") {
      const list = val
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      directives.facts = list.length > 0 ? list : null;
    } else if (key === "root" && val) {
      directives.root = val;
    } else if ((key === "alt-root" || key === "alt_root" || key === "altroot") && val) {
      directives.altRoot = val;
    } else if (key === "sandbox" && val) {
      directives.sandbox = parseSandboxDirective(val);
    }
  }

  return directives;
};

export const generateLiveFactsLean = (
  facts: Record<string, number>,
  docVersion: number,
  syncedAtIso: string,
): string => {
  const keys = Object.keys(facts).sort();
  const lines = [
    "/-",
    `  LiveSnapshot.lean — auto-generated from cached Safescript widgets (doc v${docVersion}).`,
    `  Generated at ${syncedAtIso}.`,
    "-/",
    "",
    "namespace LiveSnapshot",
    "",
    `def live_doc_version : Nat := ${Math.max(0, Math.round(docVersion))}`,
    `def live_synced_at : String := ${JSON.stringify(syncedAtIso)}`,
    "",
  ];
  for (const key of keys) {
    const val = facts[key];
    if (typeof val !== "number" || !Number.isFinite(val) || val < 0) continue;
    lines.push(`def ${key} : Nat := ${Math.round(val)}`);
  }
  lines.push("", "end LiveSnapshot", "");
  return lines.join("\n");
};

const shortDeclName = (name: string): string => {
  const parts = name.split(".");
  return parts[parts.length - 1] || name;
};

const isNewTopLevelDeclLine = (line: string): boolean => {
  if (line.startsWith(" ") || line.startsWith("\t")) return false;
  const t = line.trim();
  return /^(?:theorem|lemma|axiom|def|opaque|structure|inductive|abbrev|end|namespace|section|--|\/-)\b/.test(t);
};

export const parseLeanDocAnnotations = (leanSource: string): ParsedLeanAnnotation[] => {
  const lines = leanSource.replace(/\r\n/g, "\n").split("\n");
  const out: ParsedLeanAnnotation[] = [];
  let namespaceStack: string[] = [];
  let pendingDoc: string[] | null = null;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith("namespace ")) {
      const ns = trimmed.slice("namespace ".length).trim().split(/\s+/)[0];
      if (ns) namespaceStack.push(ns);
      pendingDoc = null;
      continue;
    }
    if (trimmed.startsWith("end ")) {
      const ns = trimmed.slice("end ".length).trim().split(/\s+/)[0];
      if (ns && namespaceStack[namespaceStack.length - 1] === ns) {
        namespaceStack.pop();
      }
      pendingDoc = null;
      continue;
    }

    if (trimmed.startsWith("/--")) {
      const collected: string[] = [];
      const rest = trimmed.slice(3);
      const endIdx = rest.indexOf("-/");
      if (endIdx >= 0) {
        collected.push(rest.slice(0, endIdx).trim());
        pendingDoc = collected;
      } else {
        if (rest.trim()) collected.push(rest.trim());
        let j = i + 1;
        while (j < lines.length) {
          const t2 = lines[j].trim();
          const closeIdx = t2.indexOf("-/");
          if (closeIdx >= 0) {
            const before = t2.slice(0, closeIdx).trim();
            if (before) collected.push(before);
            i = j;
            break;
          }
          collected.push(t2);
          j += 1;
        }
        pendingDoc = collected;
      }
      continue;
    }

    if (!trimmed) {
      continue;
    }

    const declMatch = trimmed.match(/^(theorem|lemma|axiom|def)\s+([A-Za-z_][A-Za-z0-9_.']*)/);
    if (declMatch && pendingDoc) {
      const declKind = declMatch[1] as "theorem" | "lemma" | "axiom" | "def";
      const rawName = declMatch[2];
      const qualName =
        rawName.includes(".") || namespaceStack.length === 0
          ? rawName
          : `${namespaceStack.join(".")}.${rawName}`;

      let kind: ModelNodeKind | null = null;
      let title: string | null = null;
      let issue: number | null = null;
      let widget: string | null = null;
      let observed: string | null = null;
      let target: string | null = null;
      let risk: "high" | "medium" | "low" | null = null;
      let isRoot = false;
      let isAltRoot = false;
      const detailLines: string[] = [];

      for (const docLine of pendingDoc) {
        const tagMatch = docLine.match(/^@([a-z_]+)(?:\s+(.*))?$/i);
        if (!tagMatch) {
          if (docLine) detailLines.push(docLine);
          continue;
        }
        const tag = tagMatch[1].toLowerCase();
        const val = (tagMatch[2] ?? "").trim();
        if (tag === "kind" && VALID_NODE_KINDS.has(val as ModelNodeKind)) {
          kind = val as ModelNodeKind;
        } else if (tag === "title" && val) {
          title = val;
        } else if (tag === "issue") {
          const n = Number(val.replace(/^#/, ""));
          if (Number.isInteger(n) && n > 0) issue = n;
        } else if (tag === "widget" && val) {
          widget = val;
        } else if (tag === "observed" && val) {
          observed = val;
        } else if (tag === "target" && val) {
          target = val;
        } else if (tag === "risk") {
          const r = val.toLowerCase();
          if (r === "high" || r === "medium" || r === "low") risk = r;
        } else if (tag === "root") {
          isRoot = true;
        } else if (tag === "alt_root" || tag === "altroot") {
          isAltRoot = true;
        }
      }

      // Extract declaration snippet until a blank line followed by a new top-level decl/comment
      const snippet: string[] = [];
      let sawBlank = false;
      for (let k = i; k < lines.length; k += 1) {
        const ln = lines[k];
        if (k > i && sawBlank && isNewTopLevelDeclLine(ln)) break;
        snippet.push(ln);
        sawBlank = ln.trim().length === 0;
      }
      while (snippet.length > 0 && snippet[snippet.length - 1].trim() === "") {
        snippet.pop();
      }

      out.push({
        declName: qualName,
        declKind,
        kind,
        title,
        detail: detailLines.join(" ").trim(),
        issue,
        widget,
        observed,
        target,
        risk,
        isRoot,
        isAltRoot,
        leanSource: snippet.join("\n"),
        startLine: i + 1,
      });
      pendingDoc = null;
      continue;
    }

    if (!trimmed.startsWith("@[") && !trimmed.startsWith("--")) {
      pendingDoc = null;
    }
  }

  return out;
};

export const parsePrintAxiomsDiagnostics = (
  diagnostics: ModelDiagnostic[],
): Record<string, string[]> => {
  const out: Record<string, string[]> = {};
  for (const d of diagnostics) {
    const msg = d.message || "";
    const depMatch = msg.match(/'([^']+)'\s+depends on axioms:\s*\[([^\]]*)\]/);
    if (depMatch) {
      const decl = depMatch[1].trim();
      const rawList = depMatch[2]
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      out[decl] = rawList;
      continue;
    }
    const noneMatch = msg.match(/'([^']+)'\s+does not depend on any axioms/);
    if (noneMatch) {
      out[noneMatch[1].trim()] = [];
    }
  }
  return out;
};

const humanizeDeclName = (name: string): string =>
  shortDeclName(name)
    .replace(/^(?:gap|bet|diag|fact|live)_/, "")
    .replace(/_/g, " ")
    .replace(/^\w/, (c) => c.toUpperCase());

const substituteFactPlaceholders = (
  text: string | null,
  facts: Record<string, number>,
): string | null => {
  if (!text) return null;
  return text.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, rawKey: string) => {
    const val = facts[rawKey] ?? facts[`live_${rawKey}`];
    if (val === undefined) return `{{${rawKey}}}`;
    return val.toLocaleString("en-US");
  });
};

const computeNodeStatus = (opts: {
  kind: ModelNodeKind;
  hasError: boolean;
  usesSorry: boolean;
  transitiveAxioms: string[];
  children: string[];
}): ModelNodeStatus => {
  if (opts.hasError) return "compile_error";
  if (opts.kind === "diagnosis" && !opts.usesSorry && opts.transitiveAxioms.length === 0) {
    return "proved_diagnosis";
  }
  if (opts.kind === "bet") return "untested_bet";
  if (opts.kind === "gap" || (opts.usesSorry && opts.children.length === 0)) {
    return "open_gap";
  }
  if (opts.usesSorry) return "incomplete";
  if (opts.transitiveAxioms.length > 0) return "depends_on_bets";
  if (opts.kind === "live_fact") return "live_verified";
  return "proved";
};

const collectReachable = (
  edges: Map<string, string[]>,
  start: string,
  visited = new Set<string>(),
): Set<string> => {
  if (visited.has(start)) return visited;
  visited.add(start);
  for (const kid of edges.get(start) ?? []) {
    collectReachable(edges, kid, visited);
  }
  return visited;
};

const collectDirectCatalogDeps = (
  selfName: string,
  catalogSet: Set<string>,
  declMap: Map<string, LeanWarpDeclInfo>,
): string[] => {
  const selfDecl = declMap.get(selfName);
  if (!selfDecl) return [];
  const deps = new Set<string>();
  const visited = new Set<string>();
  const stack: string[] = [
    ...(selfDecl.local_dependencies ?? []),
    ...(selfDecl.dependencies ?? []),
  ];

  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (!cur || cur === selfName) continue;
    if (catalogSet.has(cur)) {
      deps.add(cur);
      continue;
    }
    if (visited.has(cur)) continue;
    visited.add(cur);
    if (cur.includes("._proof_") || cur.includes("._match_")) {
      const helper = declMap.get(cur);
      if (helper) {
        for (const next of [
          ...(helper.local_dependencies ?? []),
          ...(helper.dependencies ?? []),
        ]) {
          stack.push(next);
        }
      }
    }
  }

  return Array.from(deps).sort();
};

export interface AssembleModelResultInput {
  code: string;
  facts: Record<string, number>;
  boundWidgets: string[];
  factsHash: string;
  leanToolchain: string;
  diagnostics: ModelDiagnostic[];
  auditDiagnostics: ModelDiagnostic[];
  declarations: LeanWarpDeclInfo[];
  holes: LeanWarpHoleInfo[];
  verifiedAt: number;
  cached: boolean;
}

export const assembleModelResult = (input: AssembleModelResultInput): ModelResult => {
  const directives = parseModelDirectives(input.code);
  const annotations = parseLeanDocAnnotations(input.code);
  const declMap = new Map<string, LeanWarpDeclInfo>();
  for (const d of input.declarations) {
    declMap.set(d.name, d);
  }

  // Index annotations by both exact name and short name (in case Lean qualified it)
  const annById = new Map<string, ParsedLeanAnnotation>();
  for (const ann of annotations) {
    let resolvedId = ann.declName;
    if (!declMap.has(resolvedId)) {
      const match = input.declarations.find(
        (d) => shortDeclName(d.name) === shortDeclName(ann.declName),
      );
      if (match) resolvedId = match.name;
    }
    annById.set(resolvedId, { ...ann, declName: resolvedId });
  }

  const catalogIds = Array.from(annById.keys());
  const catalogSet = new Set(catalogIds);
  const axiomsMap = parsePrintAxiomsDiagnostics(input.auditDiagnostics);

  // Map open tactic goal per declaration from LeanWarp holes
  const goalByDecl = new Map<string, string>();
  const sorryDecls = new Set<string>();
  for (const h of input.holes) {
    if (!h.declaration) continue;
    if (h.unfinished || h.kind === "sorry") {
      sorryDecls.add(h.declaration);
      const firstTarget = h.goals?.[0]?.target;
      if (firstTarget && !goalByDecl.has(h.declaration)) {
        goalByDecl.set(h.declaration, firstTarget);
      }
    }
  }

  const errors = input.diagnostics.filter((d) => d.severity === "error");
  const errorLines = new Set(
    errors.map((e) => e.line).filter((l): l is number => typeof l === "number"),
  );

  const unregisteredSet = new Set<string>();
  const edges = new Map<string, string[]>();
  const nodes: ModelNode[] = [];

  for (const id of catalogIds) {
    const ann = annById.get(id)!;
    const decl = declMap.get(id);
    const kind: ModelNodeKind =
      ann.kind ?? (ann.declKind === "axiom" ? "bet" : "lemma");
    const isAxiom = decl?.kind === "axiom" || ann.declKind === "axiom";

    const rawAxs = axiomsMap[id] ?? (isAxiom ? [id] : []);
    const usesSorry =
      rawAxs.includes("sorryAx") ||
      sorryDecls.has(id) ||
      Boolean(decl?.dependencies?.includes("sorryAx"));
    const customAxs = Array.from(
      new Set(
        rawAxs.filter((a) => !STD_LEAN_AXIOMS.has(a) && a !== "sorryAx"),
      ),
    ).sort();

    for (const ax of customAxs) {
      const axAnn = annById.get(ax);
      if (!axAnn || (axAnn.kind !== "bet" && axAnn.kind !== "live_fact" && axAnn.kind !== "verified_fact")) {
        unregisteredSet.add(ax);
      }
    }

    const children = collectDirectCatalogDeps(id, catalogSet, declMap);
    edges.set(id, children);

    const hasError =
      errorLines.has(ann.startLine) ||
      (decl?.start_line != null && decl?.end_line != null
        ? Array.from(errorLines).some((ln) => ln >= decl.start_line! && ln <= decl.end_line!)
        : false);

    const status = computeNodeStatus({
      kind,
      hasError,
      usesSorry,
      transitiveAxioms: customAxs,
      children,
    });

    nodes.push({
      id,
      shortName: shortDeclName(id),
      kind,
      title: substituteFactPlaceholders(ann.title, input.facts) ?? humanizeDeclName(id),
      detail: substituteFactPlaceholders(ann.detail, input.facts) ?? "",
      issue: ann.issue,
      widget: ann.widget,
      observed: substituteFactPlaceholders(ann.observed, input.facts),
      target: substituteFactPlaceholders(ann.target, input.facts),
      risk: ann.risk,
      status,
      isAxiom,
      usesSorry,
      transitiveAxioms: customAxs,
      children,
      leanType: decl?.type ?? "",
      leanSource: ann.leanSource,
      openGoal: goalByDecl.get(id) ?? null,
    });
  }

  // Flag any non-catalog axiom referenced inside the root or audit diagnostics
  for (const [declName, axs] of Object.entries(axiomsMap)) {
    if (!catalogSet.has(declName)) continue;
    for (const ax of axs) {
      if (STD_LEAN_AXIOMS.has(ax) || ax === "sorryAx") continue;
      const axAnn = annById.get(ax);
      if (!axAnn || (axAnn.kind !== "bet" && axAnn.kind !== "live_fact" && axAnn.kind !== "verified_fact")) {
        unregisteredSet.add(ax);
      }
    }
  }

  const nodeById = new Map(nodes.map((n) => [n.id, n]));
  const pickByRef = (ref: string | null): string | null => {
    if (!ref) return null;
    if (nodeById.has(ref)) return ref;
    const match = nodes.find((n) => n.shortName === shortDeclName(ref));
    return match?.id ?? null;
  };

  const rootId =
    pickByRef(directives.root) ??
    annotations.find((a) => a.isRoot)?.declName ??
    nodes.find((n) => n.kind === "goal")?.id ??
    nodes[nodes.length - 1]?.id ??
    null;

  const altRootId =
    pickByRef(directives.altRoot) ??
    annotations.find((a) => a.isAltRoot)?.declName ??
    nodes.find((n) => n.kind === "alt_path")?.id ??
    null;

  const rootNode = rootId ? nodeById.get(rootId) ?? null : null;
  const reachable = rootId ? collectReachable(edges, rootId) : new Set(catalogIds);

  const openGaps = nodes
    .filter((n) => reachable.has(n.id) && n.status === "open_gap")
    .map((n) => n.id);
  const bets = nodes
    .filter((n) => n.kind === "bet" && (rootNode ? rootNode.transitiveAxioms.includes(n.id) : true))
    .map((n) => n.id);
  const diagnoses = nodes.filter((n) => n.kind === "diagnosis").map((n) => n.id);
  const liveVerifiedCount = nodes.filter((n) => n.status === "live_verified").length;
  const provedCount = nodes.filter(
    (n) =>
      n.status === "proved" ||
      n.status === "live_verified" ||
      n.status === "proved_diagnosis",
  ).length;
  const unregisteredAxioms = Array.from(unregisteredSet).sort();

  let summaryStatus: ModelSummaryStatus;
  if (errors.length > 0 || unregisteredAxioms.length > 0) {
    summaryStatus = "needs_attention";
  } else if (rootNode?.usesSorry || openGaps.length > 0) {
    summaryStatus = "in_progress";
  } else if (bets.length > 0) {
    summaryStatus = "conditional_on_assumptions";
  } else {
    summaryStatus = "on_track";
  }

  let summary: string;
  if (errors.length > 0) {
    summary = "Some numbers in this plan do not line up right now and need a quick check.";
  } else if (unregisteredAxioms.length > 0) {
    summary = "This plan relies on an undocumented assumption that needs to be named and tracked.";
  } else if (openGaps.length > 0 && bets.length > 0) {
    summary = `Closing ${openGaps.length} open item${openGaps.length === 1 ? "" : "s"} reaches the goal — assuming ${bets.length} untested assumption${bets.length === 1 ? "" : "s"} hold true.`;
  } else if (openGaps.length > 0) {
    summary = `Closing ${openGaps.length} open item${openGaps.length === 1 ? "" : "s"} reaches the goal based on today's numbers.`;
  } else if (bets.length > 0) {
    summary = `The math reaches the goal — assuming ${bets.length} untested assumption${bets.length === 1 ? "" : "s"} hold true.`;
  } else {
    summary = "All tracked numbers and constraints currently hold.";
  }

  const audit: ModelAudit = {
    rootId,
    altRootId,
    summaryStatus,
    rootUsesSorry: Boolean(rootNode?.usesSorry),
    openGaps,
    openGapCount: openGaps.length,
    bets,
    betCount: bets.length,
    diagnoses,
    diagnosisCount: diagnoses.length,
    unregisteredAxioms,
    liveVerifiedCount,
    provedCount,
    errorCount: errors.length,
    leanToolchain: input.leanToolchain,
  };

  return {
    title: directives.title,
    summary,
    audit,
    nodes,
    diagnostics: input.diagnostics,
    boundWidgets: input.boundWidgets,
    factCount: Object.keys(input.facts).length,
    factsHash: input.factsHash,
    verifiedAt: input.verifiedAt,
    cached: input.cached,
    sandboxDefaults: directives.sandbox,
  };
};

export const summarizeModelResult = (
  result: ModelResult,
  verifyStatus: "verified" | "error",
): ModelSummary => {
  const byId = new Map(result.nodes.map((n) => [n.id, n]));
  return {
    title: result.title,
    summaryStatus: result.audit.summaryStatus,
    verifyStatus,
    openGaps: result.audit.openGaps
      .map((id) => byId.get(id))
      .filter((n): n is ModelNode => Boolean(n))
      .map((n) => ({ title: n.title, issue: n.issue, observed: n.observed })),
    untestedAssumptions: result.audit.bets
      .map((id) => byId.get(id))
      .filter((n): n is ModelNode => Boolean(n))
      .map((n) => ({ title: n.title, risk: n.risk, issue: n.issue })),
    diagnoses: result.audit.diagnoses
      .map((id) => byId.get(id)?.title)
      .filter((t): t is string => Boolean(t)),
    unregisteredAxioms: result.audit.unregisteredAxioms,
    compileErrors: result.diagnostics
      .filter((d) => d.severity === "error")
      .map((d) => d.message.trim())
      .slice(0, 8),
    verifiedAt: result.verifiedAt,
  };
};

// Strip header `-- key: value` directives? Lean accepts `--` comments natively,
// so keeping them preserves exact line numbers for diagnostics!
export const buildAuditLeanFile = (
  annotations: ParsedLeanAnnotation[],
  rootDeclNames: string[],
): string => {
  const lines = ["import Model"];
  const seen = new Set<string>();
  const add = (name: string | null) => {
    if (!name || seen.has(name)) return;
    seen.add(name);
    lines.push(`#print axioms ${name}`);
  };
  for (const r of rootDeclNames) add(r);
  for (const ann of annotations) {
    if (ann.declKind === "theorem" || ann.declKind === "lemma") {
      add(ann.declName);
    }
  }
  lines.push("");
  return lines.join("\n");
};
