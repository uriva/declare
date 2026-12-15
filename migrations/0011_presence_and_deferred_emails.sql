-- Track when a user last had the app in focus, and defer issue emails until out of focus

ALTER TABLE users ADD COLUMN last_active_at INTEGER;

CREATE TABLE IF NOT EXISTS pending_issue_emails (
  user_email TEXT NOT NULL,
  issue_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  comment_id TEXT,
  reason TEXT NOT NULL,
  base_url TEXT NOT NULL,
  cause_event_id TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_email, issue_id)
);

CREATE INDEX IF NOT EXISTS idx_pending_issue_emails_project
  ON pending_issue_emails(project_id);
