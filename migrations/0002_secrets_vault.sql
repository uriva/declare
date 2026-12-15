-- Encrypted per-project Secrets Vault (AES-256-GCM ciphertext; plaintext never returned to UI)

CREATE TABLE IF NOT EXISTS project_secrets (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  encrypted_value TEXT NOT NULL,
  hosts_json TEXT NOT NULL DEFAULT '[]',
  hint TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE,
  UNIQUE (project_id, name)
);

CREATE INDEX IF NOT EXISTS idx_project_secrets_project ON project_secrets(project_id);
