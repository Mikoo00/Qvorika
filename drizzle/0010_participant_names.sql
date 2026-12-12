ALTER TABLE attempts ADD COLUMN first_name TEXT;
--> statement-breakpoint
ALTER TABLE attempts ADD COLUMN last_name TEXT;
--> statement-breakpoint
ALTER TABLE attempts ADD COLUMN was_anonymous INTEGER NOT NULL DEFAULT 1 CHECK(was_anonymous IN (0,1));
