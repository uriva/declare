-- Core tables for declare (Living Declarative Projects + Claire)

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', -- active | paused | killed
  repo_slug TEXT,
  github_webhook_secret TEXT NOT NULL,
  claire_bot_id TEXT,
  claire_chat_link TEXT,
  claire_conversations_link TEXT,
  claire_view_chat_group_id TEXT,
  max_open_issues INTEGER NOT NULL DEFAULT 5,
  max_human_issues INTEGER NOT NULL DEFAULT 3,
  runs_since_real_change INTEGER NOT NULL DEFAULT 0,
  spin_limit INTEGER NOT NULL DEFAULT 5,
  frozen_reason TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS doc_versions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  content TEXT NOT NULL,
  commit_message TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  UNIQUE (project_id, version)
);

CREATE INDEX IF NOT EXISTS idx_doc_versions_project ON doc_versions(project_id, version DESC);

CREATE TABLE IF NOT EXISTS issues (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  number INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  kind TEXT NOT NULL, -- goal_blocker | rule_violation | goal_too_far | goal_unobservable | goal_impossible | permission | underspecified | kill_proposal
  status TEXT NOT NULL DEFAULT 'open', -- open | closed | overridden
  assignee_type TEXT NOT NULL, -- human | bot
  assignee_label TEXT NOT NULL,
  worker_bot_id TEXT,
  worker_conversations_link TEXT,
  parent_issue_id TEXT,
  doc_excerpt TEXT,
  proposed_doc_edit TEXT,
  closure_receipt TEXT,
  last_checked_at INTEGER,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  closed_at INTEGER,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  UNIQUE (project_id, number)
);

CREATE INDEX IF NOT EXISTS idx_issues_project_status ON issues(project_id, status, created_at DESC);

CREATE TABLE IF NOT EXISTS issue_comments (
  id TEXT PRIMARY KEY,
  issue_id TEXT NOT NULL,
  project_id TEXT NOT NULL,
  author TEXT NOT NULL, -- human | claire | bot:<role>
  body TEXT NOT NULL,
  receipt TEXT,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (issue_id) REFERENCES issues(id) ON DELETE CASCADE,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_issue_comments_issue ON issue_comments(issue_id, created_at ASC);

CREATE TABLE IF NOT EXISTS subscriptions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  rule_excerpt TEXT NOT NULL,
  trigger_type TEXT NOT NULL, -- github_push | doc_commit | schedule
  interval_hours INTEGER,
  check_prompt TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active', -- active | paused
  last_run_at INTEGER,
  last_status TEXT, -- pass | fail | running | null
  last_summary TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_subscriptions_project ON subscriptions(project_id, status);

-- Immutable append-only event log (never updated or deleted during normal operation)
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  timestamp INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  summary TEXT NOT NULL,
  target_type TEXT, -- project | doc | issue | subscription | bot
  target_id TEXT,
  cause_event_id TEXT,
  metadata_json TEXT,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_events_project_time ON events(project_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS auth_sessions (
  token_hash TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
