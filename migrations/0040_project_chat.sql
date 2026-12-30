-- Per-user private chat with Claire (strictly isolated by project_id + user_email)
CREATE TABLE IF NOT EXISTS project_chat_messages (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_email TEXT NOT NULL,
  author_type TEXT NOT NULL CHECK (author_type IN ('human', 'agent')),
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  model TEXT,
  turn_id TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_project_chat_user
  ON project_chat_messages(project_id, user_email, created_at, id);

CREATE TABLE IF NOT EXISTS project_chat_reads (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_email TEXT NOT NULL,
  last_read_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, user_email)
);
