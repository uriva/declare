-- Versioned project movie highlight cuts (preserving past cuts + creation dates) and public share links

CREATE TABLE IF NOT EXISTS project_movie_cuts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  subtitle TEXT,
  beats_json TEXT NOT NULL,
  generated_at INTEGER NOT NULL,
  source_version INTEGER NOT NULL DEFAULT 0,
  source_event_count INTEGER NOT NULL DEFAULT 0,
  share_token TEXT,
  shared_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_project_movie_cuts_project_time
  ON project_movie_cuts(project_id, generated_at DESC);

CREATE UNIQUE INDEX IF NOT EXISTS idx_project_movie_cuts_share_token
  ON project_movie_cuts(share_token)
  WHERE share_token IS NOT NULL;

INSERT OR IGNORE INTO project_movie_cuts
  (id, project_id, subtitle, beats_json, generated_at, source_version, source_event_count)
SELECT
  'cut_' || substr(project_id, 5) || '_' || generated_at,
  project_id,
  subtitle,
  beats_json,
  generated_at,
  source_version,
  source_event_count
FROM project_movie_highlights;
