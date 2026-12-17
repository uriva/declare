-- Chunked per-project media attachments (images, video, audio) and optional highlight media
CREATE TABLE IF NOT EXISTS project_media (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  media_kind TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  chunk_count INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  width INTEGER,
  height INTEGER,
  alt TEXT,
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_project_media_project_time
  ON project_media(project_id, created_at DESC);

CREATE TABLE IF NOT EXISTS project_media_chunks (
  media_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  byte_offset INTEGER NOT NULL,
  byte_length INTEGER NOT NULL,
  data_b64 TEXT NOT NULL,
  PRIMARY KEY (media_id, chunk_index),
  FOREIGN KEY (media_id) REFERENCES project_media(id) ON DELETE CASCADE
);

ALTER TABLE project_highlights ADD COLUMN media_url TEXT;
ALTER TABLE project_highlights ADD COLUMN media_mime TEXT;
ALTER TABLE project_highlights ADD COLUMN media_alt TEXT;
