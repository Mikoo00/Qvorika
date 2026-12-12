CREATE TABLE form_codes (
  form TEXT NOT NULL REFERENCES forms(id) ON DELETE CASCADE,
  code TEXT NOT NULL,
  label TEXT NOT NULL,
  PRIMARY KEY (form, code)
) STRICT;
--> statement-breakpoint
ALTER TABLE attempts ADD COLUMN entry_code TEXT;
--> statement-breakpoint
CREATE UNIQUE INDEX attempts_code ON attempts(form, entry_code) WHERE entry_code IS NOT NULL;
