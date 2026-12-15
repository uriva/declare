-- Cache a compact movie-frame social preview poster (1200x630) on shared cuts
ALTER TABLE project_movie_cuts ADD COLUMN og_image TEXT;
