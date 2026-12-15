ALTER TABLE issues ADD COLUMN next_wake_at INTEGER;

CREATE INDEX IF NOT EXISTS idx_issues_next_wake
  ON issues(status, assignee_type, next_wake_at);
