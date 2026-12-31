-- Per-user seen tracking for cross-project highlights feed
CREATE TABLE IF NOT EXISTS highlight_reads (
  user_email TEXT NOT NULL,
  highlight_key TEXT NOT NULL,
  project_id TEXT NOT NULL,
  seen_at INTEGER NOT NULL,
  PRIMARY KEY (user_email, highlight_key)
);

CREATE INDEX IF NOT EXISTS idx_highlight_reads_user_time
  ON highlight_reads(user_email, seen_at DESC);
