-- Store who changed the document, why, and the linked issue context for Version History

ALTER TABLE doc_versions ADD COLUMN author TEXT NOT NULL DEFAULT 'owner';
ALTER TABLE doc_versions ADD COLUMN reason TEXT;
ALTER TABLE doc_versions ADD COLUMN issue_number INTEGER;
