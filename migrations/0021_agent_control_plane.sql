-- Open-source agent control plane:
-- 1. api_tokens: bearer tokens for the declare CLI & external agents
-- 2. wake_events: monotonic per-project event log for SSE / polling wakeups
-- 3. project_locks: cooperative TTL leases so agents know who owns what
-- 4. project_webhooks: hosted per-project webhook endpoints with optional Safescript filters
-- 5. project_schedules: recurring project schedules driven by Worker cron

CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  project_id TEXT,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  last_used_at INTEGER,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens(user_email, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_api_tokens_project ON api_tokens(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS wake_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  actor TEXT NOT NULL,
  summary TEXT NOT NULL,
  payload_json TEXT,
  cause_event_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_wake_events_project_id ON wake_events(project_id, id ASC);

CREATE TABLE IF NOT EXISTS project_locks (
  project_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  owner TEXT NOT NULL,
  note TEXT,
  acquired_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, scope)
);
CREATE INDEX IF NOT EXISTS idx_project_locks_expires ON project_locks(project_id, expires_at);

CREATE TABLE IF NOT EXISTS project_webhooks (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  token_prefix TEXT NOT NULL,
  filter_code TEXT,
  secret_name TEXT,
  signature_header TEXT,
  created_by TEXT NOT NULL,
  last_triggered_at INTEGER,
  trigger_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_project_webhooks_project ON project_webhooks(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS project_schedules (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  prompt TEXT NOT NULL,
  interval_minutes INTEGER NOT NULL,
  next_run_at INTEGER NOT NULL,
  last_run_at INTEGER,
  enabled INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_project_schedules_due ON project_schedules(enabled, next_run_at ASC);
