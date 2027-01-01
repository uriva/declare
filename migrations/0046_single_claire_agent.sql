-- Migrate all existing projects to the clean per-project agent identity model:
-- every existing project has exactly one non-human agent called 'claire' ('Claire'),
-- with all existing project-scoped agent tokens, claims, subscriptions, and chat threads
-- pointing cleanly to 'claire'.

-- 1. Ensure every existing project has a 'claire' row in project_agents
INSERT OR IGNORE INTO project_agents (
  project_id, name, role, state, wake_mode,
  last_read_seq, last_post_seq, last_wake_id,
  channels_json, workspace_mode, desired_action, control_id, acked_control_id,
  display_name, event_kinds_json, created_at, updated_at
)
SELECT
  p.id, 'claire', 'coordinator', 'waiting', 'mentions',
  0, 0, COALESCE((SELECT MAX(pa.last_wake_id) FROM project_agents pa WHERE pa.project_id = p.id), 0),
  '["main"]', 'inherit', 'none', 0, 0,
  'Claire', '["*"]', p.created_at, p.updated_at
FROM projects p;

-- 2. Normalize every existing 'claire' row (display_name = 'Claire', wildcard event_kinds, carry over active wake cursor/provider)
UPDATE project_agents
SET
  display_name = 'Claire',
  event_kinds_json = '["*"]',
  state = CASE WHEN state = 'killed' THEN 'waiting' ELSE state END,
  last_wake_id = MAX(
    last_wake_id,
    COALESCE((
      SELECT MAX(pa2.last_wake_id)
      FROM project_agents pa2
      WHERE pa2.project_id = project_agents.project_id AND pa2.name != 'claire'
    ), 0)
  ),
  provider = COALESCE(
    provider,
    (
      SELECT pa2.provider
      FROM project_agents pa2
      WHERE pa2.project_id = project_agents.project_id
        AND pa2.name != 'claire'
        AND pa2.provider IS NOT NULL
      ORDER BY pa2.updated_at DESC
      LIMIT 1
    )
  )
WHERE name = 'claire';

-- 3. Re-point all project-scoped agent API tokens to 'claire' so existing keys stay valid
UPDATE api_tokens
SET
  agent_handle = 'claire',
  name = CASE
    WHEN name LIKE 'Uri''s Antigravity%' THEN REPLACE(name, 'Uri''s Antigravity', 'Claire')
    ELSE name
  END
WHERE project_id IS NOT NULL
  AND scope = 'agent'
  AND (agent_handle IS NULL OR LOWER(agent_handle) != 'claire');

-- 4. Re-point claims, deliveries, subscriptions, chat threads, locks, webhooks, schedules to 'claire'
UPDATE event_claims
SET agent_handle = 'claire'
WHERE LOWER(agent_handle) != 'claire';

UPDATE OR IGNORE event_deliveries
SET delivery_scope = 'claire'
WHERE delivery_scope != '*' AND LOWER(delivery_scope) != 'claire';

DELETE FROM event_deliveries
WHERE delivery_scope != '*' AND LOWER(delivery_scope) != 'claire';

UPDATE event_deliveries
SET claimed_by_agent = 'claire'
WHERE claimed_by_agent IS NOT NULL AND LOWER(claimed_by_agent) != 'claire';

UPDATE OR IGNORE issue_agent_subscriptions
SET agent_handle = 'claire'
WHERE LOWER(agent_handle) != 'claire';

DELETE FROM issue_agent_subscriptions
WHERE LOWER(agent_handle) != 'claire';

UPDATE project_chat_messages
SET agent_handle = 'claire'
WHERE LOWER(agent_handle) != 'claire';

UPDATE project_chat_messages
SET author_name = 'claire'
WHERE author_type = 'agent' AND LOWER(author_name) != 'claire';

UPDATE OR IGNORE project_chat_agent_reads
SET agent_handle = 'claire'
WHERE LOWER(agent_handle) != 'claire';

DELETE FROM project_chat_agent_reads
WHERE LOWER(agent_handle) != 'claire';

UPDATE project_locks
SET owner = 'claire'
WHERE owner NOT LIKE '%@%' AND LOWER(owner) != 'claire';

UPDATE project_webhooks
SET target_agent = 'claire'
WHERE target_agent IS NOT NULL AND LOWER(target_agent) != 'claire';

UPDATE project_schedules
SET target_agent = 'claire'
WHERE target_agent IS NOT NULL AND LOWER(target_agent) != 'claire';

-- 5. Normalize legacy 'coordinator' / 'uri-antigravity' author & assignee labels to 'claire'
UPDATE issues
SET assignee_label = 'claire'
WHERE assignee_type = 'claire'
  AND (assignee_label IS NULL OR LOWER(assignee_label) IN ('coordinator', 'uri-antigravity', 'agent'));

UPDATE issues
SET author = 'claire'
WHERE author IS NOT NULL AND LOWER(author) IN ('coordinator', 'uri-antigravity');

UPDATE issue_comments
SET author = 'claire'
WHERE LOWER(author) IN ('coordinator', 'uri-antigravity');

-- 6. Remove all non-claire rows from project_agents so every existing project has exactly one agent: claire
DELETE FROM project_agents
WHERE name != 'claire';
