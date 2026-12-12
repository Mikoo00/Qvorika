CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS users (
    id text PRIMARY KEY, name text NOT NULL, email text UNIQUE NOT NULL, password text NOT NULL,
    created bigint NOT NULL, registration_consent text, email_verified bigint, email_required boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS sessions (
    digest text PRIMARY KEY, owner text NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires bigint NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_owner ON sessions(owner);
CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires);
CREATE TABLE IF NOT EXISTS forms (
    id text PRIMARY KEY, owner text REFERENCES users(id), slug text UNIQUE NOT NULL,
    state text NOT NULL CHECK (state IN ('draft','published','closed')),
    content text NOT NULL, revision integer NOT NULL DEFAULT 1, created bigint NOT NULL,
    updated bigint NOT NULL, published bigint,
    visibility text NOT NULL CHECK (visibility IN ('private','public')),
    show_results boolean NOT NULL DEFAULT true, invitation_code text,
    moderated_at bigint, moderation_reason text, search_vector vector(384)
);
CREATE INDEX IF NOT EXISTS forms_owner ON forms(owner, updated DESC);
CREATE TABLE IF NOT EXISTS attempts (
    id text PRIMARY KEY, form text NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
    guest text NOT NULL, revision integer NOT NULL, started bigint NOT NULL, deadline bigint,
    view text NOT NULL, answers text NOT NULL DEFAULT '{}', result text, submitted bigint,
    draft_version bigint NOT NULL DEFAULT 0, auto_submit boolean NOT NULL DEFAULT false,
    invitation_code text, first_name text, last_name text, was_anonymous boolean NOT NULL DEFAULT true, entry_code text
);
ALTER TABLE attempts ADD COLUMN IF NOT EXISTS entry_code text;
CREATE INDEX IF NOT EXISTS attempts_guest ON attempts(form, guest, started DESC);
CREATE INDEX IF NOT EXISTS attempts_results ON attempts(form, submitted) WHERE submitted IS NOT NULL;
CREATE TABLE IF NOT EXISTS form_codes (
    form text NOT NULL REFERENCES forms(id) ON DELETE CASCADE, code text NOT NULL, label text NOT NULL,
    PRIMARY KEY (form, code)
);
CREATE TABLE IF NOT EXISTS account_tokens (
    digest text PRIMARY KEY, owner text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    purpose text NOT NULL CHECK (purpose IN ('verify','reset')), expires bigint NOT NULL, UNIQUE(owner,purpose)
);
CREATE TABLE IF NOT EXISTS rate_limits (id text PRIMARY KEY, hits integer NOT NULL, expires bigint NOT NULL);
CREATE INDEX IF NOT EXISTS rate_expiry ON rate_limits(expires);
CREATE TABLE IF NOT EXISTS feedback_messages (
    id text PRIMARY KEY, message text NOT NULL, contact text, created bigint NOT NULL,
    reported_form text, category text, reviewed_at bigint
);
ALTER TABLE feedback_messages ALTER COLUMN contact DROP NOT NULL;
ALTER TABLE feedback_messages DROP CONSTRAINT IF EXISTS feedback_messages_reported_form_fkey;
DROP INDEX IF EXISTS one_appeal;
CREATE UNIQUE INDEX IF NOT EXISTS one_pending_appeal ON feedback_messages(reported_form)
    WHERE category='appeal' AND reviewed_at IS NULL;
CREATE TABLE IF NOT EXISTS staff_actions (
    id text PRIMARY KEY, actor text NOT NULL, ticket text NOT NULL,
    action text NOT NULL, reason text, created bigint NOT NULL
);
ALTER TABLE staff_actions DROP CONSTRAINT IF EXISTS staff_actions_actor_fkey;
ALTER TABLE staff_actions DROP CONSTRAINT IF EXISTS staff_actions_ticket_fkey;
CREATE TABLE IF NOT EXISTS ai_events (
    route text NOT NULL, model text NOT NULL, outcome text NOT NULL, hour bigint NOT NULL,
    hits integer NOT NULL, last_seen bigint NOT NULL, PRIMARY KEY(route,model,outcome,hour)
);
