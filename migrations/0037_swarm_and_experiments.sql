-- Swarm roster, persistent message board, first-class experiments, and anti-waste proactive state

ALTER TABLE issues ADD COLUMN experiment_json TEXT;
ALTER TABLE wake_events ADD COLUMN target_agent TEXT;

CREATE INDEX IF NOT EXISTS idx_wake_events_project_target
  ON wake_events(project_id, target_agent, id ASC);

CREATE TABLE IF NOT EXISTS project_agents (
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'worker',
  parent_name TEXT,
  brief TEXT,
  harness TEXT,
  model TEXT,
  state TEXT NOT NULL DEFAULT 'waiting',
  wake_mode TEXT NOT NULL DEFAULT 'mentions',
  last_read_seq INTEGER NOT NULL DEFAULT 0,
  last_post_seq INTEGER NOT NULL DEFAULT 0,
  last_wake_id INTEGER NOT NULL DEFAULT 0,
  channels_json TEXT NOT NULL DEFAULT '["main"]',
  workspace_mode TEXT NOT NULL DEFAULT 'inherit',
  workspace_branch TEXT,
  workspace_path TEXT,
  activity_text TEXT,
  activity_updated_at INTEGER,
  last_error_kind TEXT,
  last_error_detail TEXT,
  quota_json TEXT,
  desired_action TEXT NOT NULL DEFAULT 'none',
  desired_model TEXT,
  control_id INTEGER NOT NULL DEFAULT 0,
  acked_control_id INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, name),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_project_agents_project_state
  ON project_agents(project_id, state, updated_at DESC);

CREATE TABLE IF NOT EXISTS board_messages (
  project_id TEXT NOT NULL,
  seq INTEGER NOT NULL,
  channel TEXT NOT NULL DEFAULT 'main',
  agent TEXT NOT NULL,
  text TEXT NOT NULL,
  mentions_json TEXT NOT NULL DEFAULT '[]',
  issue_number INTEGER,
  created_at TEXT NOT NULL,
  PRIMARY KEY (project_id, seq),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_board_messages_project_channel_seq
  ON board_messages(project_id, channel, seq ASC);

CREATE TABLE IF NOT EXISTS proactive_state (
  project_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  target_key TEXT NOT NULL,
  last_fired_at TEXT NOT NULL,
  cooldown_until TEXT NOT NULL,
  fire_count INTEGER NOT NULL DEFAULT 1,
  metadata_json TEXT,
  PRIMARY KEY (project_id, kind, target_key),
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_proactive_state_cooldown
  ON proactive_state(project_id, kind, cooldown_until);
