-- Per-user subscription plans, Stripe billing identifiers, and Claire LLM-run budget tracking

ALTER TABLE users ADD COLUMN plan TEXT NOT NULL DEFAULT 'free';
ALTER TABLE users ADD COLUMN stripe_customer_id TEXT;
ALTER TABLE users ADD COLUMN stripe_subscription_id TEXT;
ALTER TABLE users ADD COLUMN subscription_status TEXT;
ALTER TABLE users ADD COLUMN current_period_start INTEGER;
ALTER TABLE users ADD COLUMN current_period_end INTEGER;
ALTER TABLE users ADD COLUMN custom_llm_run_limit INTEGER;
ALTER TABLE users ADD COLUMN budget_exhausted_at INTEGER;
ALTER TABLE users ADD COLUMN budget_exhausted_id TEXT;

CREATE INDEX IF NOT EXISTS idx_users_stripe_customer ON users(stripe_customer_id);
CREATE INDEX IF NOT EXISTS idx_users_stripe_subscription ON users(stripe_subscription_id);
