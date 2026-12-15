-- Allow Claire to choose an optional custom tag label and color on each issue

ALTER TABLE issues ADD COLUMN tag_label TEXT;
ALTER TABLE issues ADD COLUMN tag_color TEXT;
