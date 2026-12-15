-- Store real user email on sessions and projects instead of generic "human"/"Founder" labels

ALTER TABLE auth_sessions ADD COLUMN email TEXT NOT NULL DEFAULT 'owner@localhost';
ALTER TABLE projects ADD COLUMN owner_email TEXT NOT NULL DEFAULT 'owner@localhost';

UPDATE issues
SET assignee_label = 'owner@localhost'
WHERE assignee_type = 'human' AND assignee_label IN ('human', 'Founder');

UPDATE events
SET actor = 'owner@localhost'
WHERE actor = 'human';

UPDATE issue_comments
SET author = 'owner@localhost'
WHERE author = 'human';
