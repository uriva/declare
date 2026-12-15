-- Enforce at most one active agent watcher per project and store its event
-- subscription cursor (`acked_event_id`) directly in declare D1.

CREATE TABLE IF NOT EXISTS project_agent_state (
  project_id TEXT PRIMARY KEY,
  active_watcher_id TEXT,
  active_watcher_label TEXT,
  connected_at INTEGER,
  last_seen_at INTEGER,
  acked_event_id INTEGER NOT NULL DEFAULT 0
);
