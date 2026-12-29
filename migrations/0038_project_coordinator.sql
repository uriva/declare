-- Allow project admins to choose which admin's agent coordinates the project.
-- NULL defaults to projects.owner_email (or fallback admin if owner is no longer admin).
ALTER TABLE projects ADD COLUMN coordinator_email TEXT;
