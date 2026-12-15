-- Raise default project max_open_issues from 5 to 30 so Claire can maintain
-- full Goal trees and parallel bot-driven sub-issues while max_human_issues
-- continues to strictly protect human attention.
UPDATE projects
SET max_open_issues = 30
WHERE max_open_issues <= 5;
