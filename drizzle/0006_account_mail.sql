ALTER TABLE users ADD COLUMN email_verified INTEGER;
--> statement-breakpoint
ALTER TABLE users ADD COLUMN email_required INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
CREATE TABLE account_tokens (
  digest TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK(purpose IN ('verify','reset')),
  expires INTEGER NOT NULL,
  UNIQUE(owner,purpose)
) STRICT;
--> statement-breakpoint
CREATE INDEX account_tokens_expiry ON account_tokens(expires);
