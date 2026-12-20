import type { Env } from "../types";
import type { ModelDiagnostic } from "../../src/types";
import {
  DECLARE_MODEL_PRELUDE_LEAN,
  type LeanWarpDeclInfo,
  type LeanWarpHoleInfo,
} from "../../src/lib/modelSpec";

export const DEFAULT_LEANWARP_BASE = "https://api.isagoge.in/v1/leanwarp";
export const DEFAULT_LEAN_TOOLCHAIN = "leanprover/lean4:v4.37.1";
export const MAX_DAILY_LEANWARP_RUNS_PER_PROJECT = 20;

const OP_POLL_MAX_ATTEMPTS = 6;
const OP_WAIT_SECONDS = 20;
const ENV_POLL_MAX_ATTEMPTS = 20;

export class LeanWarpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(message: string, status = 502, code = "leanwarp_error") {
    super(message);
    this.name = "LeanWarpError";
    this.status = status;
    this.code = code;
  }
}

export interface VerifyModelOnLeanWarpInput {
  env: Env;
  projectId: string;
  modelLean: string;
  liveFactsLean: string;
  auditLean: string;
  toolchain?: string;
  baseFetch?: typeof fetch;
  now?: number;
}

export interface VerifyModelOnLeanWarpOutput {
  diagnostics: ModelDiagnostic[];
  auditDiagnostics: ModelDiagnostic[];
  declarations: LeanWarpDeclInfo[];
  holes: LeanWarpHoleInfo[];
  toolchain: string;
  durationMs: number;
  workspaceId: string;
}

const getLeanWarpBase = (env: Env): string =>
  (env.LEANWARP_BASE_URL || DEFAULT_LEANWARP_BASE).replace(/\/+$/, "");

const requireApiKey = (env: Env): string => {
  const key = env.LEANWARP_API_KEY?.trim();
  if (!key) {
    throw new LeanWarpError(
      "Model verification service is not configured on this server.",
      503,
      "leanwarp_unconfigured",
    );
  }
  return key;
};

const getStateValue = async (
  db: D1Database,
  key: string,
): Promise<string | null> => {
  const row = (await db
    .prepare("SELECT value FROM leanwarp_state WHERE key = ? LIMIT 1")
    .bind(key)
    .first()) as { value?: unknown } | null;
  return row && typeof row.value === "string" ? row.value : null;
};

const setStateValue = async (
  db: D1Database,
  key: string,
  value: string,
  now: number,
): Promise<void> => {
  await db
    .prepare(
      `INSERT INTO leanwarp_state (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at`,
    )
    .bind(key, value, now)
    .run();
};

const checkAndIncrementDailyQuota = async (
  db: D1Database,
  projectId: string,
  now: number,
): Promise<void> => {
  const day = new Date(now).toISOString().slice(0, 10);
  const key = `quota:${projectId}:${day}`;
  const raw = await getStateValue(db, key);
  const current = raw ? Number(raw) : 0;
  const count = Number.isFinite(current) && current >= 0 ? Math.floor(current) : 0;
  if (count >= MAX_DAILY_LEANWARP_RUNS_PER_PROJECT) {
    throw new LeanWarpError(
      `Daily model verification cap reached (${MAX_DAILY_LEANWARP_RUNS_PER_PROJECT}/day for this project). Cached results remain available.`,
      429,
      "leanwarp_daily_quota",
    );
  }
  await setStateValue(db, key, String(count + 1), now);
};

const makeIdemKey = (): string => {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID().replace(/-/g, "");
  }
  return `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
};

const lwRequest = async (opts: {
  baseUrl: string;
  apiKey: string;
  method: string;
  path: string;
  body?: unknown;
  idempotent?: boolean;
  baseFetch: typeof fetch;
}): Promise<{ status: number; data: Record<string, unknown> }> => {
  const headers: Record<string, string> = {
    Authorization: `Bearer ${opts.apiKey}`,
    Accept: "application/json",
  };
  if (opts.body !== undefined) {
    headers["Content-Type"] = "application/json";
  }
  if (opts.idempotent) {
    headers["Idempotency-Key"] = makeIdemKey();
  }
  const url = `${opts.baseUrl}${opts.path.startsWith("/") ? opts.path : `/${opts.path}`}`;
  const fetchFn = opts.baseFetch;
  const res = await fetchFn(url, {
    method: opts.method,
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let parsed: Record<string, unknown> = {};
  if (text) {
    try {
      const json = JSON.parse(text);
      if (json && typeof json === "object" && !Array.isArray(json)) {
        parsed = json as Record<string, unknown>;
      }
    } catch {
      parsed = { raw: text.slice(0, 400) };
    }
  }
  return { status: res.status, data: parsed };
};

const extractErrorMessage = (data: Record<string, unknown>, status: number): string => {
  const errObj = data.error;
  if (errObj && typeof errObj === "object" && !Array.isArray(errObj)) {
    const rec = errObj as Record<string, unknown>;
    if (typeof rec.message === "string" && rec.message.trim()) {
      return rec.message.trim();
    }
    if (typeof rec.code === "string" && rec.code.trim()) {
      return rec.code.trim();
    }
  }
  if (typeof data.message === "string" && data.message.trim()) {
    return data.message.trim();
  }
  return `Verification service HTTP ${status}`;
};

const ensureEnvironment = async (opts: {
  env: Env;
  baseUrl: string;
  apiKey: string;
  toolchain: string;
  baseFetch: typeof fetch;
  now: number;
}): Promise<string> => {
  const cacheKey = `env:${opts.toolchain}:nomathlib`;
  const cached = await getStateValue(opts.env.DB, cacheKey);
  if (cached) return cached;

  const created = await lwRequest({
    baseUrl: opts.baseUrl,
    apiKey: opts.apiKey,
    method: "POST",
    path: "/environments",
    body: {
      lean_toolchain: opts.toolchain,
      mathlib: false,
    },
    idempotent: true,
    baseFetch: opts.baseFetch,
  });

  if (created.status !== 200 && created.status !== 201 && created.status !== 202) {
    throw new LeanWarpError(
      extractErrorMessage(created.data, created.status),
      created.status,
    );
  }

  let envObj = created.data;
  const envId = typeof envObj.environment_id === "string" ? envObj.environment_id : "";
  if (!envId) {
    throw new LeanWarpError("LeanWarp did not return an environment_id.");
  }

  if (created.status === 202 || envObj.state === "building" || envObj.state === "queued") {
    for (let i = 0; i < ENV_POLL_MAX_ATTEMPTS; i += 1) {
      const polled = await lwRequest({
        baseUrl: opts.baseUrl,
        apiKey: opts.apiKey,
        method: "GET",
        path: `/environments/${encodeURIComponent(envId)}`,
        baseFetch: opts.baseFetch,
      });
      envObj = polled.data;
      if (envObj.state === "ready") break;
      if (envObj.state === "failed" || envObj.state === "cancelled") {
        throw new LeanWarpError(
          `Environment build ${String(envObj.state)}: ${extractErrorMessage(envObj, polled.status)}`,
        );
      }
    }
    if (envObj.state !== "ready") {
      throw new LeanWarpError("LeanWarp environment build timed out.", 504, "timeout");
    }
  }

  await setStateValue(opts.env.DB, cacheKey, envId, opts.now);
  return envId;
};

const createFreshWorkspace = async (opts: {
  env: Env;
  projectId: string;
  environmentId: string;
  baseUrl: string;
  apiKey: string;
  baseFetch: typeof fetch;
  now: number;
}): Promise<{ workspaceId: string; revision: number }> => {
  const created = await lwRequest({
    baseUrl: opts.baseUrl,
    apiKey: opts.apiKey,
    method: "POST",
    path: "/workspaces",
    body: {
      environment_id: opts.environmentId,
      max_spend_microusd: null,
    },
    idempotent: true,
    baseFetch: opts.baseFetch,
  });
  if (created.status !== 200 && created.status !== 201) {
    throw new LeanWarpError(
      extractErrorMessage(created.data, created.status),
      created.status,
    );
  }
  const workspaceId =
    typeof created.data.workspace_id === "string" ? created.data.workspace_id : "";
  if (!workspaceId) {
    throw new LeanWarpError("LeanWarp did not return a workspace_id.");
  }
  const revision = Number(created.data.revision ?? 0);
  await setStateValue(
    opts.env.DB,
    `ws:${opts.projectId}:${opts.environmentId}`,
    workspaceId,
    opts.now,
  );
  return { workspaceId, revision: Number.isFinite(revision) ? revision : 0 };
};

const ensureWorkspace = async (opts: {
  env: Env;
  projectId: string;
  environmentId: string;
  baseUrl: string;
  apiKey: string;
  baseFetch: typeof fetch;
  now: number;
}): Promise<{ workspaceId: string; revision: number }> => {
  const cacheKey = `ws:${opts.projectId}:${opts.environmentId}`;
  const cachedId = await getStateValue(opts.env.DB, cacheKey);
  if (cachedId) {
    const existing = await lwRequest({
      baseUrl: opts.baseUrl,
      apiKey: opts.apiKey,
      method: "GET",
      path: `/workspaces/${encodeURIComponent(cachedId)}`,
      baseFetch: opts.baseFetch,
    });
    if (existing.status === 200) {
      if (String(existing.data.state ?? "") === "stopping") {
        return createFreshWorkspace(opts);
      }
      const revision = Number(existing.data.revision ?? 0);
      return {
        workspaceId: cachedId,
        revision: Number.isFinite(revision) ? revision : 0,
      };
    }
    if (existing.status !== 404) {
      throw new LeanWarpError(
        extractErrorMessage(existing.data, existing.status),
        existing.status,
      );
    }
  }
  return createFreshWorkspace(opts);
};

const normalizeDiagnostics = (rawList: unknown, fallbackFile: string): ModelDiagnostic[] => {
  if (!Array.isArray(rawList)) return [];
  const out: ModelDiagnostic[] = [];
  for (const item of rawList) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const raw =
      rec.raw && typeof rec.raw === "object" && !Array.isArray(rec.raw)
        ? (rec.raw as Record<string, unknown>)
        : null;
    const sevRaw = String(rec.severity ?? raw?.severity ?? "info").toLowerCase();
    const severity: ModelDiagnostic["severity"] =
      sevRaw === "error" ? "error" : sevRaw === "warning" ? "warning" : "info";
    const pos =
      raw?.pos && typeof raw.pos === "object" && !Array.isArray(raw.pos)
        ? (raw.pos as Record<string, unknown>)
        : null;
    const message = String(rec.message ?? raw?.data ?? "").trim();
    if (!message) continue;
    out.push({
      severity,
      message,
      line: typeof pos?.line === "number" ? pos.line : null,
      column: typeof pos?.column === "number" ? pos.column : null,
      file: typeof raw?.fileName === "string" ? raw.fileName : fallbackFile,
    });
  }
  return out;
};

const runSequentialOperation = async (opts: {
  baseUrl: string;
  apiKey: string;
  workspaceId: string;
  revision: number;
  kind: string;
  payload: Record<string, unknown>;
  baseFetch: typeof fetch;
}): Promise<Record<string, unknown>> => {
  const submitted = await lwRequest({
    baseUrl: opts.baseUrl,
    apiKey: opts.apiKey,
    method: "POST",
    path: `/workspaces/${encodeURIComponent(opts.workspaceId)}/operations`,
    body: {
      kind: opts.kind,
      expected_revision: opts.revision,
      payload: opts.payload,
    },
    idempotent: true,
    baseFetch: opts.baseFetch,
  });
  if (submitted.status !== 200 && submitted.status !== 202) {
    throw new LeanWarpError(
      extractErrorMessage(submitted.data, submitted.status),
      submitted.status,
    );
  }
  const opId = typeof submitted.data.operation_id === "string" ? submitted.data.operation_id : "";
  if (!opId) {
    throw new LeanWarpError(`LeanWarp did not return an operation_id for ${opts.kind}.`);
  }

  for (let i = 0; i < OP_POLL_MAX_ATTEMPTS; i += 1) {
    const polled = await lwRequest({
      baseUrl: opts.baseUrl,
      apiKey: opts.apiKey,
      method: "GET",
      path: `/operations/${encodeURIComponent(opId)}?wait_seconds=${OP_WAIT_SECONDS}`,
      baseFetch: opts.baseFetch,
    });
    if (polled.status !== 200) {
      throw new LeanWarpError(
        extractErrorMessage(polled.data, polled.status),
        polled.status,
      );
    }
    const state = String(polled.data.state ?? "");
    if (state === "completed") {
      const envResult = polled.data.result;
      if (envResult && typeof envResult === "object" && !Array.isArray(envResult)) {
        const inner = (envResult as Record<string, unknown>).result;
        if (inner && typeof inner === "object" && !Array.isArray(inner)) {
          return inner as Record<string, unknown>;
        }
        return envResult as Record<string, unknown>;
      }
      return {};
    }
    if (state === "failed" || state === "cancelled") {
      throw new LeanWarpError(
        `LeanWarp operation ${opts.kind} ${state}: ${extractErrorMessage(polled.data, polled.status)}`,
      );
    }
  }
  throw new LeanWarpError(`LeanWarp operation ${opts.kind} timed out.`, 504, "timeout");
};

export const verifyModelOnLeanWarp = async (
  input: VerifyModelOnLeanWarpInput,
): Promise<VerifyModelOnLeanWarpOutput> => {
  const apiKey = requireApiKey(input.env);
  const baseUrl = getLeanWarpBase(input.env);
  const toolchain = input.toolchain || DEFAULT_LEAN_TOOLCHAIN;
  const baseFetch: typeof fetch =
    input.baseFetch ?? ((req, init) => globalThis.fetch(req, init));
  const now = input.now ?? Date.now();

  await checkAndIncrementDailyQuota(input.env.DB, input.projectId, now);

  const startedAt = Date.now();
  const environmentId = await ensureEnvironment({
    env: input.env,
    baseUrl,
    apiKey,
    toolchain,
    baseFetch,
    now,
  });

  const ws = await ensureWorkspace({
    env: input.env,
    projectId: input.projectId,
    environmentId,
    baseUrl,
    apiKey,
    baseFetch,
    now,
  });

  let workspaceId = ws.workspaceId;
  let revision = ws.revision;

  try {
    const filesPayload = {
      "DeclareModel.lean": DECLARE_MODEL_PRELUDE_LEAN,
      "LiveSnapshot.lean": input.liveFactsLean,
      "Model.lean": input.modelLean,
      "_Audit.lean": input.auditLean,
    };
    let upload = await lwRequest({
      baseUrl,
      apiKey,
      method: "PUT",
      path: `/workspaces/${encodeURIComponent(workspaceId)}/files`,
      body: {
        expected_revision: revision,
        files: filesPayload,
      },
      idempotent: true,
      baseFetch,
    });
    if (upload.status === 409) {
      const fresh = await createFreshWorkspace({
        env: input.env,
        projectId: input.projectId,
        environmentId,
        baseUrl,
        apiKey,
        baseFetch,
        now,
      });
      workspaceId = fresh.workspaceId;
      revision = fresh.revision;
      upload = await lwRequest({
        baseUrl,
        apiKey,
        method: "PUT",
        path: `/workspaces/${encodeURIComponent(workspaceId)}/files`,
        body: {
          expected_revision: revision,
          files: filesPayload,
        },
        idempotent: true,
        baseFetch,
      });
    }
    if (upload.status !== 200) {
      throw new LeanWarpError(
        extractErrorMessage(upload.data, upload.status),
        upload.status,
      );
    }
    revision = Number(upload.data.revision ?? revision);

    const checkRes = await runSequentialOperation({
      baseUrl,
      apiKey,
      workspaceId,
      revision,
      kind: "check",
      payload: { file: "Model.lean", strict: false },
      baseFetch,
    });
    const diagnostics = normalizeDiagnostics(checkRes.diagnostics, "Model.lean");
    const hasErrors = diagnostics.some((d) => d.severity === "error");

    if (hasErrors) {
      return {
        diagnostics,
        auditDiagnostics: [],
        declarations: [],
        holes: [],
        toolchain,
        durationMs: Math.max(0, Date.now() - startedAt),
        workspaceId,
      };
    }

    const extractRes = await runSequentialOperation({
      baseUrl,
      apiKey,
      workspaceId,
      revision,
      kind: "extract_decls",
      payload: { file: "Model.lean" },
      baseFetch,
    });
    const holesRes = await runSequentialOperation({
      baseUrl,
      apiKey,
      workspaceId,
      revision,
      kind: "holes",
      payload: { file: "Model.lean", goals: true },
      baseFetch,
    });
    const auditRes = await runSequentialOperation({
      baseUrl,
      apiKey,
      workspaceId,
      revision,
      kind: "check",
      payload: { file: "_Audit.lean", strict: false },
      baseFetch,
    });

    return {
      diagnostics,
      auditDiagnostics: normalizeDiagnostics(auditRes.diagnostics, "_Audit.lean"),
      declarations: Array.isArray(extractRes.declarations)
        ? (extractRes.declarations as LeanWarpDeclInfo[])
        : [],
      holes: Array.isArray(holesRes.holes)
        ? (holesRes.holes as LeanWarpHoleInfo[])
        : [],
      toolchain,
      durationMs: Math.max(0, Date.now() - startedAt),
      workspaceId,
    };
  } finally {
    // Always stop the workspace immediately so idle time is never billed.
    await lwRequest({
      baseUrl,
      apiKey,
      method: "POST",
      path: `/workspaces/${encodeURIComponent(workspaceId)}/stop`,
      body: {},
      idempotent: true,
      baseFetch,
    }).catch((err) => {
      console.warn(
        `[leanwarp] failed to stop workspace ${workspaceId}: ${
          err instanceof Error ? err.message : String(err)
        }`,
      );
    });
  }
};
