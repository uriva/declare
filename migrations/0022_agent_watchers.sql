-- Track live connected `declare watch` SSE watchers per project (with TTL heartbeat)
CREATE TABLE IF NOT EXISTS agent_watchers (
  project_id TEXT NOT NULL,
  watcher_id TEXT NOT NULL,
  label TEXT NOT NULL,
  connected_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, watcher_id)
);
CREATE INDEX IF NOT EXISTS idx_agent_watchers_seen ON agent_watchers(project_id, last_seen_at);
