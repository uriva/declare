-- Link agent turns, models, and per-issue token attribution
ALTER TABLE project_usage ADD COLUMN turn_id TEXT;
CREATE INDEX IF NOT EXISTS idx_project_usage_project_turn
  ON project_usage(project_id, turn_id);

ALTER TABLE issues ADD COLUMN author_model TEXT;
ALTER TABLE issues ADD COLUMN author_turn_id TEXT;

ALTER TABLE issue_comments ADD COLUMN model TEXT;
ALTER TABLE issue_comments ADD COLUMN turn_id TEXT;
CREATE INDEX IF NOT EXISTS idx_issue_comments_project_turn
  ON issue_comments(project_id, turn_id);

CREATE TABLE IF NOT EXISTS project_turn_issues (
  project_id TEXT NOT NULL,
  turn_id TEXT NOT NULL,
  issue_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, turn_id, issue_id),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  FOREIGN KEY (issue_id) REFERENCES issues(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_project_turn_issues_issue
  ON project_turn_issues(project_id, issue_id);
