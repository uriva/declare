CREATE TABLE IF NOT EXISTS issue_notifications (
  user_email TEXT NOT NULL,
  issue_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  comment_id TEXT,
  notified_at INTEGER NOT NULL,
  PRIMARY KEY (user_email, issue_id)
);

CREATE INDEX IF NOT EXISTS idx_issue_notifications_project_user
  ON issue_notifications(project_id, user_email);
