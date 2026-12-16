-- Dedicated audit log for Vault HTTP proxy access (kept separate from the main project event log)
CREATE TABLE IF NOT EXISTS vault_access_logs (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  timestamp INTEGER NOT NULL,
  actor TEXT NOT NULL,
  action TEXT NOT NULL, -- vault.proxy | vault.proxy_blocked
  method TEXT,
  host TEXT,
  path TEXT,
  status INTEGER,
  secrets_used_json TEXT NOT NULL DEFAULT '[]',
  error_code TEXT,
  summary TEXT NOT NULL,
  metadata_json TEXT,
  FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_vault_access_logs_project_time
  ON vault_access_logs(project_id, timestamp DESC);

INSERT OR IGNORE INTO vault_access_logs (
  id,
  project_id,
  timestamp,
  actor,
  action,
  method,
  host,
  path,
  status,
  secrets_used_json,
  error_code,
  summary,
  metadata_json
)
SELECT
  id,
  project_id,
  timestamp,
  actor,
  action,
  CASE WHEN metadata_json IS NOT NULL AND json_valid(metadata_json) THEN json_extract(metadata_json, '$.method') ELSE NULL END,
  CASE WHEN metadata_json IS NOT NULL AND json_valid(metadata_json) THEN json_extract(metadata_json, '$.host') ELSE NULL END,
  CASE WHEN metadata_json IS NOT NULL AND json_valid(metadata_json) THEN json_extract(metadata_json, '$.path') ELSE NULL END,
  CASE
    WHEN metadata_json IS NOT NULL AND json_valid(metadata_json) AND json_type(metadata_json, '$.status') IN ('integer', 'real')
      THEN CAST(json_extract(metadata_json, '$.status') AS INTEGER)
    ELSE NULL
  END,
  CASE
    WHEN metadata_json IS NOT NULL AND json_valid(metadata_json) AND json_type(metadata_json, '$.secretsUsed') = 'array'
      THEN json_extract(metadata_json, '$.secretsUsed')
    WHEN metadata_json IS NOT NULL AND json_valid(metadata_json) AND json_extract(metadata_json, '$.secretName') IS NOT NULL
      THEN json_array(json_extract(metadata_json, '$.secretName'))
    ELSE '[]'
  END,
  CASE WHEN metadata_json IS NOT NULL AND json_valid(metadata_json) THEN json_extract(metadata_json, '$.code') ELSE NULL END,
  summary,
  metadata_json
FROM events
WHERE action IN ('vault.proxy', 'vault.proxy_blocked');

DELETE FROM events
WHERE action IN ('vault.proxy', 'vault.proxy_blocked');
