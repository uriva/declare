-- Cache live Safescript metric widget outputs per project and code hash

CREATE TABLE IF NOT EXISTS widget_cache (
  project_id TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  result_json TEXT NOT NULL,
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, code_hash)
);
