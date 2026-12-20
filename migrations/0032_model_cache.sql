CREATE TABLE IF NOT EXISTS model_cache (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL,
  facts_hash TEXT NOT NULL,
  input_hash TEXT NOT NULL,
  lean_toolchain TEXT NOT NULL DEFAULT 'leanprover/lean4:v4.37.1',
  verify_status TEXT NOT NULL DEFAULT 'verified',
  result_json TEXT NOT NULL,
  verified_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, code_hash)
);

CREATE INDEX IF NOT EXISTS idx_model_cache_project_verified
  ON model_cache(project_id, verified_at DESC);

CREATE TABLE IF NOT EXISTS leanwarp_state (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
