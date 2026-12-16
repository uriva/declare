-- Project highlights feed entries (highlights, lowlights, notable fixes, campaigns, theses, major changes, milestones)
CREATE TABLE IF NOT EXISTS project_highlights (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'highlight',
  badge TEXT,
  title TEXT NOT NULL,
  body TEXT,
  author TEXT NOT NULL,
  issue_number INTEGER,
  doc_version INTEGER,
  link_url TEXT,
  link_label TEXT,
  event_id TEXT,
  event_ids_json TEXT,
  metric_json TEXT,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_project_highlights_project_time
  ON project_highlights(project_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_project_highlights_time
  ON project_highlights(created_at DESC);
