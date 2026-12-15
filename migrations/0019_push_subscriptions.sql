-- Web Push subscriptions for PWA notification dot & issue alerts (replaces issue emails)
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  user_email TEXT NOT NULL,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_email
  ON push_subscriptions(user_email);

-- Clear any deferred issue assignment emails since issue emails are permanently disabled
DELETE FROM pending_issue_emails;
