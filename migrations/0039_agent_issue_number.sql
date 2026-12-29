-- Track which issue a live swarm agent is currently working on (ephemeral live state).
ALTER TABLE project_agents ADD COLUMN issue_number INTEGER;
