ALTER TABLE attempts ADD COLUMN auto_submit INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE INDEX attempts_due ON attempts(form,deadline) WHERE auto_submit=1 AND result IS NULL;
