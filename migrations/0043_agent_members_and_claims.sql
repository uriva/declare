-- Per-project Agent Members, scoped tokens, 3-mode lease-based event claiming
-- (direct / claimable up-for-grabs / broadcast), thread subscriptions, and per-agent Chat threads

-- 1. Bind API tokens to a specific (project_id, agent_handle) when issued for an agent member
ALTER TABLE api_tokens ADD COLUMN agent_handle TEXT;
CREATE INDEX IF NOT EXISTS idx_api_tokens_project_agent
  ON api_tokens(project_id, agent_handle);

-- 2. Enrich per-project agents into first-class Agent Members with bio, Vault secret allowlist,
--    subscription event filters, and optional push webhook notifications
ALTER TABLE project_agents ADD COLUMN display_name TEXT;
ALTER TABLE project_agents ADD COLUMN bio TEXT;
ALTER TABLE project_agents ADD COLUMN provider TEXT;
ALTER TABLE project_agents ADD COLUMN allowed_secrets_json TEXT;
ALTER TABLE project_agents ADD COLUMN event_kinds_json TEXT;
ALTER TABLE project_agents ADD COLUMN push_url TEXT;
ALTER TABLE project_agents ADD COLUMN push_secret TEXT;

-- 3. Distinguish direct (agent-specific), claimable (up-for-grabs pool), and broadcast (fan-out) wake events,
--    and allow webhooks/schedules to target a specific agent or delivery mode
ALTER TABLE wake_events ADD COLUMN delivery_mode TEXT NOT NULL DEFAULT 'broadcast';
CREATE INDEX IF NOT EXISTS idx_wake_events_project_mode
  ON wake_events(project_id, delivery_mode, target_agent, id ASC);

ALTER TABLE project_webhooks ADD COLUMN target_agent TEXT;
ALTER TABLE project_webhooks ADD COLUMN delivery_mode TEXT;
ALTER TABLE project_schedules ADD COLUMN target_agent TEXT;
ALTER TABLE project_schedules ADD COLUMN delivery_mode TEXT;

-- 4. Explicit per-issue agent thread subscriptions (agents subscribed to an issue receive direct wake-ups)
CREATE TABLE IF NOT EXISTS issue_agent_subscriptions (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  issue_id TEXT NOT NULL REFERENCES issues(id) ON DELETE CASCADE,
  agent_handle TEXT NOT NULL,
  subscribed_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, issue_id, agent_handle)
);

CREATE INDEX IF NOT EXISTS idx_issue_agent_subs_issue
  ON issue_agent_subscriptions(project_id, issue_id);

-- 5. Lease-based event claiming & delivery tracking
--    delivery_scope = agent_handle for 'direct' and 'broadcast' (independent per agent)
--    delivery_scope = '*' for 'claimable' (up-for-grabs pool: strictly 1 winning agent across the project)
CREATE TABLE IF NOT EXISTS event_claims (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  agent_handle TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'acked', 'released', 'expired')),
  event_ids_json TEXT NOT NULL,
  max_event_id INTEGER NOT NULL,
  lease_expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_event_claims_project_agent_status
  ON event_claims(project_id, agent_handle, status, lease_expires_at);

CREATE TABLE IF NOT EXISTS event_deliveries (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  delivery_scope TEXT NOT NULL,
  wake_event_id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'claimed' CHECK (status IN ('claimed', 'acked', 'dead_letter')),
  claim_id TEXT,
  claimed_by_agent TEXT,
  attempts INTEGER NOT NULL DEFAULT 1,
  lease_expires_at INTEGER,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, delivery_scope, wake_event_id)
);

CREATE INDEX IF NOT EXISTS idx_event_deliveries_scope_status
  ON event_deliveries(project_id, delivery_scope, status, lease_expires_at);

CREATE INDEX IF NOT EXISTS idx_event_deliveries_claim
  ON event_deliveries(claim_id);

-- 6. Per-agent private chat threads (defaults to 'claire' for backwards compatibility)
ALTER TABLE project_chat_messages ADD COLUMN agent_handle TEXT NOT NULL DEFAULT 'claire';
CREATE INDEX IF NOT EXISTS idx_project_chat_user_agent
  ON project_chat_messages(project_id, user_email, agent_handle, created_at, id);

CREATE TABLE IF NOT EXISTS project_chat_agent_reads (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_email TEXT NOT NULL,
  agent_handle TEXT NOT NULL,
  last_read_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, user_email, agent_handle)
);

INSERT OR IGNORE INTO project_chat_agent_reads (project_id, user_email, agent_handle, last_read_at)
SELECT project_id, user_email, 'claire', last_read_at
FROM project_chat_reads;
