-- Live agent execution runs so the UI always shows who is working and what they are doing right now

CREATE TABLE IF NOT EXISTS agent_runs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  agent_name TEXT NOT NULL,
  role TEXT NOT NULL, -- claire | worker
  issue_id TEXT,
  issue_number INTEGER,
  status TEXT NOT NULL DEFAULT 'running', -- running | done | failed
  current_step TEXT NOT NULL,
  conversations_link TEXT,
  started_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  finished_at INTEGER,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_agent_runs_project ON agent_runs(project_id, status, updated_at DESC);
