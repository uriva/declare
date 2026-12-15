CREATE TABLE IF NOT EXISTS project_members (
  project_id TEXT NOT NULL,
  email TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member',
  invited_by TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, email)
);

CREATE INDEX IF NOT EXISTS idx_project_members_email
  ON project_members(email);

INSERT OR IGNORE INTO project_members (project_id, email, role, invited_by, created_at)
SELECT id, lower(trim(owner_email)), 'admin', lower(trim(owner_email)), created_at
FROM projects
WHERE owner_email IS NOT NULL AND trim(owner_email) != '';
