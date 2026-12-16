-- One-time 6-digit sign-in codes sent alongside magic links
CREATE TABLE IF NOT EXISTS auth_login_codes (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL,
  used_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_auth_login_codes_email_created
  ON auth_login_codes(email, created_at DESC);
