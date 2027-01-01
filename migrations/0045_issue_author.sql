-- Store the real author (agent handle or human email) on issues instead of hardcoding 'claire'
ALTER TABLE issues ADD COLUMN author TEXT;
