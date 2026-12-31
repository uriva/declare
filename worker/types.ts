export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  AUTH_SECRET: string;
  TOOL_SECRET: string;
  VAULT_ENCRYPTION_KEY?: string;
  FORWARD_EMAIL_API_KEY?: string;
  EMAIL_FROM?: string;
  VAPID_SUBJECT?: string;
  ADMIN_EMAIL?: string;
  UNLIMITED_EMAILS?: string;
  BASE_URL?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  LEANWARP_API_KEY?: string;
  LEANWARP_BASE_URL?: string;
  DECISION_API_KEY?: string;
  GEMINI_API_KEY?: string;
  DECISION_MODEL?: string;
  GEMINI_DECISION_MODEL?: string;
  DECISION_PROVIDER?: string;
  POSTHOG_PROJECT_TOKEN?: string;
  POSTHOG_HOST?: string;
}

export const getVaultKey = (env: Env): string =>
  env.VAULT_ENCRYPTION_KEY || env.TOOL_SECRET;
