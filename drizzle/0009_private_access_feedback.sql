ALTER TABLE forms ADD COLUMN invitation_code TEXT;
--> statement-breakpoint
ALTER TABLE attempts ADD COLUMN invitation_code TEXT;
--> statement-breakpoint
UPDATE forms SET invitation_code=lower(hex(randomblob(8))) WHERE owner IS NOT NULL AND visibility='private';
--> statement-breakpoint
CREATE TABLE feedback_messages (
  id TEXT PRIMARY KEY,
  message TEXT NOT NULL,
  contact TEXT,
  created INTEGER NOT NULL
) STRICT;
--> statement-breakpoint
CREATE INDEX feedback_created ON feedback_messages(created DESC);
