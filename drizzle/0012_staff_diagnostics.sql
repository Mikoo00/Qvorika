CREATE TABLE ai_request_counts (
  hour INTEGER NOT NULL,
  route TEXT NOT NULL,
  model TEXT NOT NULL,
  outcome TEXT NOT NULL,
  hits INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (hour, route, model, outcome)
) STRICT;
--> statement-breakpoint
ALTER TABLE feedback_messages ADD COLUMN category TEXT;
--> statement-breakpoint
ALTER TABLE staff_actions ADD COLUMN reason TEXT;
--> statement-breakpoint
ALTER TABLE forms ADD COLUMN moderation_reason TEXT;
--> statement-breakpoint
CREATE INDEX staff_action_history ON staff_actions(ticket, created DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX one_pending_appeal ON feedback_messages(reported_form) WHERE category='appeal' AND reviewed_at IS NULL;
