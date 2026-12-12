ALTER TABLE forms ADD COLUMN visibility TEXT NOT NULL DEFAULT 'private'
  CHECK(visibility IN ('public','private'));
--> statement-breakpoint
UPDATE forms SET visibility='public' WHERE slug='demo';
--> statement-breakpoint
CREATE INDEX forms_catalog ON forms(published DESC) WHERE visibility='public' AND state='published';
