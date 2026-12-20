import type { Env } from "../types";
import type { ModelResult, ModelSummary } from "../../src/types";
import {
  assembleModelResult,
  buildAuditLeanFile,
  extractDocumentModelCodes,
  generateLiveFactsLean,
  parseLeanDocAnnotations,
  parseModelDirectives,
  summarizeModelResult,
} from "../../src/lib/modelSpec";
import {
  extractDocumentWidgetCodes,
  extractWidgetNumericFacts,
  parseWidgetBlock,
  parseWidgetDirectives,
  type WidgetMetricData,
} from "../../src/lib/widgetSpec";
import { sha256Hex } from "./crypto";
import { DEFAULT_LEAN_TOOLCHAIN, verifyModelOnLeanWarp } from "./leanWarp";
import { getLatestDocVersion } from "./store";
import { runProjectDocumentWidget } from "./widgets";

export class ModelExecutionError extends Error {
  readonly codeHash: string;
  readonly modelTitle: string | null;

  constructor(
    message: string,
    meta: { codeHash: string; modelTitle: string | null },
  ) {
    super(message);
    this.name = "ModelExecutionError";
    this.codeHash = meta.codeHash;
    this.modelTitle = meta.modelTitle;
  }
}

export interface ProjectWidgetFactsResult {
  facts: Record<string, number>;
  docVersion: number;
  factsHash: string;
  liveFactsLean: string;
  boundWidgets: string[];
}

const canonicalSortedJson = (obj: Record<string, number>): string => {
  const sorted: Record<string, number> = {};
  for (const k of Object.keys(obj).sort()) {
    sorted[k] = obj[k];
  }
  return JSON.stringify(sorted);
};

export const collectProjectWidgetFacts = async (
  env: Env,
  projectId: string,
  filterWidgetTitles: string[] | null = null,
  opts?: { baseFetch?: typeof fetch; now?: number },
): Promise<ProjectWidgetFactsResult> => {
  const latestDoc = await getLatestDocVersion(env.DB, projectId);
  const now = opts?.now ?? Date.now();
  const docVersion = latestDoc?.version ?? 0;
  const facts: Record<string, number> = {};
  const boundWidgets: string[] = [];

  if (!latestDoc) {
    const factsHash = await sha256Hex("{}");
    return {
      facts,
      docVersion,
      factsHash,
      liveFactsLean: generateLiveFactsLean(facts, docVersion, new Date(now).toISOString()),
      boundWidgets,
    };
  }

  const filterLower =
    filterWidgetTitles && filterWidgetTitles.length > 0
      ? new Set(filterWidgetTitles.map((t) => t.trim().toLowerCase()).filter(Boolean))
      : null;

  const widgetCodes = extractDocumentWidgetCodes(latestDoc.content);
  for (const rawCode of widgetCodes) {
    const normalized = rawCode.replace(/\r\n/g, "\n").trim();
    if (!normalized) continue;
    const parsed = parseWidgetBlock(normalized);
    const title =
      parsed.kind === "static"
        ? parsed.data.title ?? null
        : parsed.directives.title;
    if (filterLower && (!title || !filterLower.has(title.trim().toLowerCase()))) {
      continue;
    }

    let data: WidgetMetricData | null = null;
    if (parsed.kind === "static") {
      data = parsed.data;
    } else {
      const codeHash = await sha256Hex(normalized);
      const cached = (await env.DB.prepare(
        "SELECT result_json FROM widget_cache WHERE project_id = ? AND code_hash = ? LIMIT 1",
      )
        .bind(projectId, codeHash)
        .first()) as { result_json?: unknown } | null;

      if (cached && typeof cached.result_json === "string") {
        try {
          data = JSON.parse(cached.result_json) as WidgetMetricData;
        } catch {
          data = null;
        }
      }

      // Only execute the free Safescript widget once if it has never been cached yet.
      if (!data) {
        try {
          data = await runProjectDocumentWidget(
            env,
            {
              projectId,
              code: normalized,
              forceRefresh: false,
            },
            opts?.baseFetch,
          );
        } catch {
          data = null;
        }
      }
    }

    if (data) {
      const extracted = extractWidgetNumericFacts(title, data);
      if (Object.keys(extracted).length > 0) {
        Object.assign(facts, extracted);
        if (title) boundWidgets.push(title);
      }
    }
  }

  const factsHash = await sha256Hex(canonicalSortedJson(facts));
  const syncedAtIso = new Date(now).toISOString().replace(/\.\d{3}Z$/, "Z");
  const liveFactsLean = generateLiveFactsLean(facts, docVersion, syncedAtIso);

  return {
    facts,
    docVersion,
    factsHash,
    liveFactsLean,
    boundWidgets,
  };
};

export interface RunProjectModelInput {
  projectId: string;
  code: string;
  forceRefresh?: boolean;
  allowDraft?: boolean;
  baseFetch?: typeof fetch;
  now?: number;
}

export const runProjectDocumentModel = async (
  env: Env,
  input: RunProjectModelInput,
): Promise<{ model: ModelResult; cached: boolean }> => {
  const normalizedCode = input.code.replace(/\r\n/g, "\n").trim();
  const directives = parseModelDirectives(normalizedCode);
  const now = input.now ?? Date.now();

  if (!normalizedCode) {
    throw new ModelExecutionError("Model code is required.", {
      codeHash: await sha256Hex(""),
      modelTitle: directives.title,
    });
  }

  if (!input.allowDraft) {
    const latestDoc = await getLatestDocVersion(env.DB, input.projectId);
    if (!latestDoc) {
      throw new ModelExecutionError("Project document not found.", {
        codeHash: await sha256Hex(normalizedCode),
        modelTitle: directives.title,
      });
    }
    const committed = extractDocumentModelCodes(latestDoc.content);
    if (!committed.includes(normalizedCode)) {
      throw new ModelExecutionError(
        "Only models committed to the latest project document can run.",
        {
          codeHash: await sha256Hex(normalizedCode),
          modelTitle: directives.title,
        },
      );
    }
  }

  const codeHash = await sha256Hex(normalizedCode);
  const factsBundle = await collectProjectWidgetFacts(
    env,
    input.projectId,
    directives.facts,
    { baseFetch: input.baseFetch, now },
  );
  const inputHash = await sha256Hex(
    `${DEFAULT_LEAN_TOOLCHAIN}\n${codeHash}\n${factsBundle.factsHash}`,
  );

  // Strict zero-waste cache checks for committed models
  if (!input.allowDraft && !input.forceRefresh) {
    const cachedRow = (await env.DB.prepare(
      `SELECT input_hash, verify_status, result_json, verified_at
       FROM model_cache
       WHERE project_id = ? AND code_hash = ?
       LIMIT 1`,
    )
      .bind(input.projectId, codeHash)
      .first()) as {
      input_hash?: unknown;
      verify_status?: unknown;
      result_json?: unknown;
      verified_at?: unknown;
    } | null;

    if (cachedRow && typeof cachedRow.result_json === "string") {
      const verifyStatus = String(cachedRow.verify_status ?? "verified");
      const verifiedAt = Number(cachedRow.verified_at ?? 0);
      const exactHit = String(cachedRow.input_hash ?? "") === inputHash;
      const withinRefreshWindow =
        now - verifiedAt < directives.refreshMinutes * 60_000;

      if (verifyStatus !== "error" && (exactHit || withinRefreshWindow)) {
        try {
          const parsed = JSON.parse(cachedRow.result_json) as ModelResult;
          return { model: { ...parsed, cached: true }, cached: true };
        } catch {
          // Fall through to re-verify
        }
      }
    }
  }

  const annotations = parseLeanDocAnnotations(normalizedCode);
  const rootDecls: string[] = [];
  if (directives.root) rootDecls.push(directives.root);
  if (directives.altRoot) rootDecls.push(directives.altRoot);
  for (const ann of annotations) {
    if (ann.isRoot || ann.isAltRoot || ann.kind === "goal") {
      rootDecls.push(ann.declName);
    }
  }
  const auditLean = buildAuditLeanFile(annotations, rootDecls);

  let verifyOutput;
  try {
    verifyOutput = await verifyModelOnLeanWarp({
      env,
      projectId: input.projectId,
      modelLean: normalizedCode,
      liveFactsLean: factsBundle.liveFactsLean,
      auditLean,
      toolchain: DEFAULT_LEAN_TOOLCHAIN,
      baseFetch: input.baseFetch,
      now,
    });
  } catch (err) {
    throw new ModelExecutionError(
      err instanceof Error ? err.message : String(err),
      { codeHash, modelTitle: directives.title },
    );
  }

  const model = assembleModelResult({
    code: normalizedCode,
    facts: factsBundle.facts,
    boundWidgets: factsBundle.boundWidgets,
    factsHash: factsBundle.factsHash,
    leanToolchain: verifyOutput.toolchain,
    diagnostics: verifyOutput.diagnostics,
    auditDiagnostics: verifyOutput.auditDiagnostics,
    declarations: verifyOutput.declarations,
    holes: verifyOutput.holes,
    verifiedAt: now,
    cached: false,
  });

  const verifyStatus: "verified" | "error" =
    model.audit.errorCount > 0 || model.audit.unregisteredAxioms.length > 0
      ? "error"
      : "verified";

  if (!input.allowDraft) {
    await env.DB.prepare(
      `INSERT INTO model_cache (
         project_id, code_hash, facts_hash, input_hash,
         lean_toolchain, verify_status, result_json, verified_at
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(project_id, code_hash) DO UPDATE SET
         facts_hash = excluded.facts_hash,
         input_hash = excluded.input_hash,
         lean_toolchain = excluded.lean_toolchain,
         verify_status = excluded.verify_status,
         result_json = excluded.result_json,
         verified_at = excluded.verified_at`,
    )
      .bind(
        input.projectId,
        codeHash,
        factsBundle.factsHash,
        inputHash,
        verifyOutput.toolchain,
        verifyStatus,
        JSON.stringify(model),
        now,
      )
      .run();
  }

  return { model, cached: false };
};

export const listCachedProjectModelSummaries = async (
  db: D1Database,
  projectId: string,
  latestDocContent: string | null,
): Promise<ModelSummary[]> => {
  if (!latestDocContent) return [];
  const codes = extractDocumentModelCodes(latestDocContent);
  if (codes.length === 0) return [];

  const out: ModelSummary[] = [];
  for (const code of codes) {
    const codeHash = await sha256Hex(code.replace(/\r\n/g, "\n").trim());
    const row = (await db
      .prepare(
        `SELECT verify_status, result_json
         FROM model_cache
         WHERE project_id = ? AND code_hash = ?
         LIMIT 1`,
      )
      .bind(projectId, codeHash)
      .first()) as { verify_status?: unknown; result_json?: unknown } | null;
    if (!row || typeof row.result_json !== "string") continue;
    try {
      const parsed = JSON.parse(row.result_json) as ModelResult;
      const verifyStatus: "verified" | "error" =
        String(row.verify_status ?? "verified") === "error" ? "error" : "verified";
      out.push(summarizeModelResult(parsed, verifyStatus));
    } catch {
      // skip corrupt cache entry
    }
  }
  return out;
};

// Re-export directive parser for convenience in callers verifying widget titles
export { parseWidgetDirectives };
