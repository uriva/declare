-- Attach proposed document edits to the exact comment where they were proposed

ALTER TABLE issue_comments ADD COLUMN proposed_doc_edit TEXT;
