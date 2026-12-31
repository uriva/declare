-- Optional decision model gate at the end of hosted webhooks
ALTER TABLE project_webhooks ADD COLUMN decision_prompt TEXT;
ALTER TABLE project_webhooks ADD COLUMN decision_threshold REAL;
