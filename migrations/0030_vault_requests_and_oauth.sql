-- Inline issue Vault requests + native OAuth 2.0 Vault connections
ALTER TABLE issues ADD COLUMN vault_requests_json TEXT;
ALTER TABLE issue_comments ADD COLUMN vault_requests_json TEXT;

ALTER TABLE project_secrets ADD COLUMN secret_kind TEXT NOT NULL DEFAULT 'static';
ALTER TABLE project_secrets ADD COLUMN oauth_meta_json TEXT;
ALTER TABLE project_secrets ADD COLUMN encrypted_oauth_json TEXT;

CREATE TABLE IF NOT EXISTS oauth_pending_states (
  state TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  secret_name TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  issue_id TEXT,
  provider TEXT,
  authorize_url TEXT NOT NULL,
  token_url TEXT NOT NULL,
  client_id TEXT NOT NULL,
  encrypted_client_secret TEXT,
  scopes_json TEXT NOT NULL DEFAULT '[]',
  hosts_json TEXT NOT NULL DEFAULT '[]',
  code_verifier TEXT NOT NULL,
  use_pkce INTEGER NOT NULL DEFAULT 1,
  token_auth_method TEXT NOT NULL DEFAULT 'auto',
  return_path TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_oauth_pending_states_expires ON oauth_pending_states(expires_at);
