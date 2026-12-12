ALTER TABLE forms ADD COLUMN moderated_at INTEGER;
--> statement-breakpoint
ALTER TABLE feedback_messages ADD COLUMN reported_form TEXT;
--> statement-breakpoint
ALTER TABLE feedback_messages ADD COLUMN reviewed_at INTEGER;
--> statement-breakpoint
CREATE TABLE staff_actions (
  id TEXT PRIMARY KEY,
  actor TEXT NOT NULL,
  ticket TEXT NOT NULL,
  action TEXT NOT NULL CHECK(action IN ('review','hide','restore')),
  created INTEGER NOT NULL
) STRICT;
--> statement-breakpoint
CREATE INDEX feedback_inbox ON feedback_messages(created DESC, id DESC) WHERE reviewed_at IS NULL;
