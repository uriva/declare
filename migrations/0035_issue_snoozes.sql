CREATE TABLE IF NOT EXISTS issue_snoozes (
  user_email TEXT NOT NULL,
  issue_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  snoozed_until INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_email, issue_id)
);

CREATE INDEX IF NOT EXISTS idx_issue_snoozes_project_user
  ON issue_snoozes(project_id, user_email);

CREATE INDEX IF NOT EXISTS idx_issue_snoozes_until
  ON issue_snoozes(snoozed_until);
