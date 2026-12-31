import type {
  DecisionProvider,
  NoulDecisionQuestion,
} from "@uriv/chaff";
import type { Env } from "../types";

export const DEFAULT_WEBHOOK_DECISION_THRESHOLD = 0.65;
export const MAX_WEBHOOK_DECISION_PROMPT_CHARS = 4_000;
export const MAX_SAFESCRIPT_DECISION_CALLS_PER_RUN = 5;

type ChaffModule = typeof import("@uriv/chaff");

const createDecisionFallbackSchema = (z: ChaffModule["z"]) =>
  z
    .object({
      decision: z
        .boolean()
        .describe(
          "True only if the condition is clearly satisfied with confidence meeting the threshold; otherwise false.",
        ),
    })
    .strict();

type ChaffRuntime = {
  chaff: ChaffModule;
  decisionFallbackSchema: ReturnType<typeof createDecisionFallbackSchema>;
};

let cachedChaffRuntime: ChaffRuntime | null = null;

// Lazily import @uriv/chaff on first request-time decision evaluation instead of
// at module top level: @uriv/chaff initializes throwerCatcher() via
// crypto.randomUUID() at import time, which Cloudflare Workers forbids in
// global scope (error 10021).
const loadChaffRuntime = async (): Promise<ChaffRuntime> => {
  if (cachedChaffRuntime) return cachedChaffRuntime;
  const chaff = await import("@uriv/chaff");
  cachedChaffRuntime = {
    chaff,
    decisionFallbackSchema: createDecisionFallbackSchema(chaff.z),
  };
  return cachedChaffRuntime;
};

export const sanitizeDecisionPrompt = (
  raw: unknown,
): string | null => {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string") {
    throw new Error("decisionPrompt must be a string.");
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.length > MAX_WEBHOOK_DECISION_PROMPT_CHARS) {
    throw new Error(
      `decisionPrompt must be at most ${MAX_WEBHOOK_DECISION_PROMPT_CHARS} characters.`,
    );
  }
  return trimmed;
};

export const sanitizeDecisionThreshold = (raw: unknown): number | null => {
  if (raw === undefined || raw === null || raw === "") return null;
  const num = typeof raw === "number" ? raw : Number(raw);
  if (!Number.isFinite(num) || num < 0 || num > 1) {
    throw new Error("decisionThreshold must be a number between 0 and 1.");
  }
  return Math.round(num * 1000) / 1000;
};

export const resolveDecisionConfigFromEnv = (
  env?: Pick<Env, "DECISION_API_KEY" | "GEMINI_API_KEY" | "DECISION_PROVIDER">,
): { apiKey: string | null; provider: DecisionProvider | null } => {
  const apiKey =
    env?.DECISION_API_KEY?.trim() || env?.GEMINI_API_KEY?.trim() || null;
  const rawProvider = env?.DECISION_PROVIDER?.trim().toLowerCase();
  const provider: DecisionProvider | null =
    rawProvider === "gemini" ||
    rawProvider === "jev" ||
    rawProvider === "respan"
      ? rawProvider
      : null;
  return { apiKey, provider };
};

export interface EvaluateWebhookDecisionInput {
  question: string;
  instructions?: string | null;
  context: unknown;
  threshold?: number | null;
  apiKey?: string | null;
  provider?: DecisionProvider | null;
}

export interface WebhookDecisionResult {
  trigger: boolean;
  score: number | null;
  threshold: number;
  source: "decision_model" | "gen_json_fallback";
}

const wrapWithDecisionEnv = <T>(
  chaff: ChaffModule,
  apiKey: string | null | undefined,
  provider: DecisionProvider | null | undefined,
  fn: () => Promise<T>,
): Promise<T> => {
  let wrapped = fn;
  const cleanKey = apiKey?.trim() || "";
  if (cleanKey) {
    wrapped = chaff.injectDecisionToken(cleanKey)(wrapped);
    wrapped = chaff.injectGeminiToken(cleanKey)(wrapped);
  }
  if (provider) {
    wrapped = chaff.injectDecisionProvider(provider)(wrapped);
  }
  return wrapped();
};

const runFallbackGenJson = async (
  runtime: ChaffRuntime,
  state: Record<string, unknown>,
  questionText: string,
  instructions: string | null | undefined,
  threshold: number,
): Promise<WebhookDecisionResult> => {
  const { chaff, decisionFallbackSchema } = runtime;
  const systemPrompt = [
    instructions?.trim() ||
      `Decide whether the condition or question is true: ${questionText}`,
    `Question: ${questionText}`,
    `Return {"decision": true} only if the condition is clearly true/satisfied (confidence >= ${threshold}); otherwise return {"decision": false}.`,
  ].join("\n\n");

  const rawResult = await chaff.genJson(
    {
      provider: "google",
      tier: "lite",
      disableThinking: true,
      disableDecisionRouting: true,
    },
    systemPrompt,
    decisionFallbackSchema,
  )(JSON.stringify(state));

  const parsed = decisionFallbackSchema.parse(rawResult);
  return {
    trigger: parsed.decision,
    score: null,
    threshold,
    source: "gen_json_fallback",
  };
};

export const evaluateWebhookDecision = async (
  input: EvaluateWebhookDecisionInput,
): Promise<WebhookDecisionResult> => {
  const questionText =
    typeof input.question === "string" && input.question.trim()
      ? input.question.trim()
      : "Should this webhook event trigger the agent?";
  const threshold =
    input.threshold != null && Number.isFinite(input.threshold)
      ? Math.max(0, Math.min(1, input.threshold))
      : DEFAULT_WEBHOOK_DECISION_THRESHOLD;
  const instructions = input.instructions?.trim() || null;

  const state: Record<string, unknown> =
    typeof input.context === "object" &&
    input.context !== null &&
    !Array.isArray(input.context)
      ? (input.context as Record<string, unknown>)
      : { context: input.context ?? "" };

  const runtime = await loadChaffRuntime();
  const { chaff } = runtime;

  return await wrapWithDecisionEnv(
    chaff,
    input.apiKey,
    input.provider,
    async () => {
      const cleanKey = input.apiKey?.trim() || "";
      const hasModel = chaff.isDecisionModelAvailable();
      if (!hasModel && !cleanKey) {
        throw new Error(
          "Decision model is not configured (missing DECISION_API_KEY / GEMINI_API_KEY).",
        );
      }

      if (!hasModel) {
        return await runFallbackGenJson(
          runtime,
          state,
          questionText,
          instructions,
          threshold,
        );
      }

      const decisionQuestion: NoulDecisionQuestion = {
        type: "noul",
        instructions:
          instructions ??
          `Decide whether the condition or question is true: ${questionText}`,
        criteria: {
          true: `The condition '${questionText}' is clearly true / satisfied.`,
          false: `The condition '${questionText}' is false / not satisfied or negative.`,
        },
      };

      try {
        const answers = await chaff.callDecisionModel(state, {
          decision: decisionQuestion,
        });
        const answer = answers.decision;
        if (answer?.type === "noul" && Number.isFinite(answer.noul)) {
          return {
            trigger: answer.noul >= threshold,
            score: answer.noul,
            threshold,
            source: "decision_model",
          };
        }
        return {
          trigger: false,
          score: null,
          threshold,
          source: "decision_model",
        };
      } catch (primaryErr) {
        // If a test injected a failing mock without a Gemini key, fail closed immediately
        if (chaff.isDecisionModelInjected() && !cleanKey) {
          throw primaryErr;
        }
        if (!cleanKey) {
          throw primaryErr;
        }
        console.warn(
          "[webhook-decision] primary chaff callDecisionModel failed, falling back to genJson:",
          primaryErr,
        );
        return await runFallbackGenJson(
          runtime,
          state,
          questionText,
          instructions,
          threshold,
        );
      }
    },
  );
};
