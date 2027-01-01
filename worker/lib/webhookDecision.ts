import type {
  BooleanDecisionResult,
  DecisionProvider,
} from "@uriv/chaff";
import type { Env } from "../types";

export const DEFAULT_WEBHOOK_DECISION_THRESHOLD = 0.65;
export const MAX_WEBHOOK_DECISION_PROMPT_CHARS = 4_000;
export const MAX_SAFESCRIPT_DECISION_CALLS_PER_RUN = 5;

type ChaffModule = typeof import("@uriv/chaff");

let cachedChaff: ChaffModule | null = null;

// Lazily import @uriv/chaff on first request-time decision evaluation instead of
// at module top level: @uriv/chaff initializes throwerCatcher() via
// crypto.randomUUID() at import time, which Cloudflare Workers forbids in
// global scope (error 10021).
const loadChaff = async (): Promise<ChaffModule> => {
  if (cachedChaff) return cachedChaff;
  cachedChaff = await import("@uriv/chaff");
  return cachedChaff;
};

export const sanitizeDecisionPrompt = (raw: unknown): string | null => {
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

export type WebhookDecisionResult = BooleanDecisionResult;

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

export const evaluateWebhookDecision = async (
  input: EvaluateWebhookDecisionInput,
): Promise<WebhookDecisionResult> => {
  const questionText =
    typeof input.question === "string" && input.question.trim()
      ? input.question.trim()
      : "Should this webhook event trigger the agent?";
  const chaff = await loadChaff();

  return await wrapWithDecisionEnv(
    chaff,
    input.apiKey,
    input.provider,
    async () => {
      const cleanKey = input.apiKey?.trim() || "";
      if (!chaff.isDecisionModelAvailable() && !cleanKey) {
        throw new Error(
          "Decision model is not configured (missing DECISION_API_KEY / GEMINI_API_KEY).",
        );
      }

      return await chaff.evaluateBooleanDecision({
        question: questionText,
        instructions: input.instructions,
        context: input.context,
        threshold: input.threshold ?? DEFAULT_WEBHOOK_DECISION_THRESHOLD,
        allowFallbackOnPrimaryError: Boolean(cleanKey),
        onPrimaryError: (primaryErr) => {
          console.warn(
            "[webhook-decision] primary chaff callDecisionModel failed, falling back to genJson:",
            primaryErr,
          );
        },
      });
    },
  );
};
