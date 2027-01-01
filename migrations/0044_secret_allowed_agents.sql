-- Optional per-secret agent access allowlist.
-- NULL means every agent on the project can use this secret (default).
-- JSON array of lowercase agent handles (e.g. '["muse"]') restricts access to only those agents.
ALTER TABLE project_secrets ADD COLUMN allowed_agents_json TEXT;
