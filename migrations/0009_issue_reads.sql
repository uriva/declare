CREATE TABLE IF NOT EXISTS issue_reads (
  user_email TEXT NOT NULL,
  issue_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  last_read_at INTEGER NOT NULL,
  PRIMARY KEY (user_email, issue_id)
);

CREATE INDEX IF NOT EXISTS idx_issue_reads_project_user
  ON issue_reads(project_id, user_email);
