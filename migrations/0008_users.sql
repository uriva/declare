-- Track signed-up users (for new-signup alerts) and throttle magic-link emails

CREATE TABLE IF NOT EXISTS users (
  email TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL
);

INSERT OR IGNORE INTO users (email, created_at, last_login_at)
SELECT lower(trim(owner_email)), MIN(created_at), MAX(updated_at)
FROM projects
WHERE trim(owner_email) <> ''
GROUP BY lower(trim(owner_email));

INSERT OR IGNORE INTO users (email, created_at, last_login_at)
SELECT lower(trim(email)), MIN(created_at), MAX(created_at)
FROM auth_sessions
WHERE trim(email) <> ''
GROUP BY lower(trim(email));

CREATE TABLE IF NOT EXISTS magic_link_requests (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_magic_link_requests_email_time
  ON magic_link_requests(email, created_at DESC);
