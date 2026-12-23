CREATE TABLE IF NOT EXISTS shared_files (
  id TEXT PRIMARY KEY,
  owner_email TEXT NOT NULL,
  title TEXT NOT NULL,
  slug TEXT NOT NULL,
  content TEXT NOT NULL DEFAULT '',
  version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE(owner_email, slug)
);

CREATE INDEX IF NOT EXISTS idx_shared_files_owner
  ON shared_files(owner_email, updated_at DESC);

CREATE TABLE IF NOT EXISTS shared_file_projects (
  shared_file_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  connected_by TEXT NOT NULL,
  connected_at INTEGER NOT NULL,
  PRIMARY KEY (shared_file_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_shared_file_projects_project
  ON shared_file_projects(project_id, connected_at ASC);
