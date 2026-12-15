-- Per-turn agent token usage telemetry reported by dcl watch / dcl usage sync
CREATE TABLE IF NOT EXISTS project_usage (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  harness TEXT NOT NULL,
  model TEXT,
  thread_id TEXT,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  cache_write_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  cost_usd REAL,
  duration_ms INTEGER,
  subagent_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_project_usage_project_time
  ON project_usage(project_id, created_at DESC);
