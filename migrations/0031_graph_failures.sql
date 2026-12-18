-- Track broken document graphs (live widgets and Mermaid diagrams) for
-- deduplicated, spam-free Claire notifications.

CREATE TABLE IF NOT EXISTS graph_failures (
  project_id TEXT NOT NULL,
  graph_hash TEXT NOT NULL,
  kind TEXT NOT NULL,
  title TEXT,
  error_message TEXT NOT NULL,
  is_transient INTEGER NOT NULL DEFAULT 0,
  consecutive_failures INTEGER NOT NULL DEFAULT 1,
  first_failed_at INTEGER NOT NULL,
  last_failed_at INTEGER NOT NULL,
  notified_at INTEGER,
  PRIMARY KEY (project_id, graph_hash),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_graph_failures_project_last
  ON graph_failures(project_id, last_failed_at DESC);
