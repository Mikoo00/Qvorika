ALTER TABLE forms ADD COLUMN show_results INTEGER NOT NULL DEFAULT 1
  CHECK(show_results IN (0,1));
