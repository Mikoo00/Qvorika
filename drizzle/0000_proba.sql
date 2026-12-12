CREATE TABLE users (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
  password TEXT NOT NULL, created INTEGER NOT NULL
) STRICT;
--> statement-breakpoint
CREATE TABLE sessions (
  digest TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES users(id), expires INTEGER NOT NULL
) STRICT;
--> statement-breakpoint
CREATE INDEX sessions_expiry ON sessions(expires);
--> statement-breakpoint
CREATE TABLE forms (
  id TEXT PRIMARY KEY, owner TEXT REFERENCES users(id), slug TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK(state IN ('draft','published','closed')),
  content TEXT NOT NULL, revision INTEGER NOT NULL DEFAULT 1,
  created INTEGER NOT NULL, updated INTEGER NOT NULL, published INTEGER
) STRICT;
--> statement-breakpoint
CREATE INDEX forms_owner ON forms(owner, updated DESC);
--> statement-breakpoint
CREATE TABLE attempts (
  id TEXT PRIMARY KEY, form TEXT NOT NULL REFERENCES forms(id), guest TEXT NOT NULL,
  revision INTEGER NOT NULL, started INTEGER NOT NULL, deadline INTEGER,
  view TEXT NOT NULL, answers TEXT NOT NULL DEFAULT '{}', result TEXT, submitted INTEGER
) STRICT;
--> statement-breakpoint
CREATE INDEX attempts_guest ON attempts(form, guest, started DESC);
--> statement-breakpoint
CREATE INDEX attempts_results ON attempts(form, submitted) WHERE submitted IS NOT NULL;
--> statement-breakpoint
CREATE TABLE rate_limits (
  id TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires INTEGER NOT NULL
) STRICT;
--> statement-breakpoint
CREATE INDEX rate_limits_expiry ON rate_limits(expires);
